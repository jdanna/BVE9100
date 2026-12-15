// bve-decklink: plays the desktop app's recorder picture on a Blackmagic DeckLink, as NTSC 525i59.94, 8-bit 4:2:2 (UYVY).
// The app (desktop/src/main/decklink.ts) starts it and keeps it running. Nothing of the DeckLink SDK is linked: the
// dispatch file finds the Desktop Video library at run time (dlopen on Linux, a CFBundle on a Mac and COM on Windows), so
// a system without Desktop Video lists no driver.
//
// stdin: packets with a 16-byte little-endian header: 4 ASCII bytes of kind, u32 length, u16 width, u16 height, u32
// sequence number, then the payload.
//   BVDC  a command, UTF-8 text: "decklink list", "decklink <name>" or "decklink off"
//   BVDF  a frame, 720x486 RGBA (what the canvas gives). The newest frame always wins. The device shows the last one again
//         when no new one has come.
// The end of stdin stops the output (BVE_DECKLINK_OFF if it played) and ends the program.
//
// stdout, one line each: BVE_DECKLINK_DEVICE <name> (one for each device, then) BVE_DECKLINK_DEVICES <n>,
// BVE_DECKLINK_NODRIVER, BVE_DECKLINK_ON <name>, BVE_DECKLINK_OFF, BVE_DECKLINK_ERROR <text>. Other lines are for the log.
//
// BVE_DECKLINK_LIST=1 (or --list) prints the list and exits. BVE_DECKLINK_DUMP=<file> adds a device "dump", which writes the
// frames it would show to the file, on its own clock: ffmpeg reads it as -f rawvideo -pixel_format uyvy422 -video_size
// 720x486 -framerate 30000/1001.
//
// Twin: emulator/src/mame/chyron/decklinkout.cpp in https://github.com/jdanna/MaxineStudio, which plays the MAXINE!'s second
// screen the same way. The device code and the colour conversion are its.
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <objbase.h>
#include <oleauto.h>
#include <io.h>
#include <fcntl.h>
#include "DeckLinkAPI.h"
#include "DeckLinkAPI_i.c"
#endif
#include "DeckLinkAPIDispatch.cpp"

// Linux's and Windows' COM headers define this, and CoreFoundation's should, but it's harmless if they don't
#ifndef STDMETHODCALLTYPE
#define STDMETHODCALLTYPE
#endif

namespace {

constexpr unsigned WIDTH = 720, HEIGHT = 486, ROW_BYTES = WIDTH * 2;
constexpr size_t FRAME_BYTES = size_t(ROW_BYTES) * HEIGHT; // UYVY
constexpr size_t RGBA_BYTES = size_t(WIDTH) * HEIGHT * 4;
constexpr size_t MAX_COMMAND = 4096;

// NTSC runs at 30000/1001 frames a second
constexpr BMDTimeScale TIME_SCALE = 30000;
constexpr BMDTimeValue FRAME_DURATION = 1001;
constexpr unsigned PREROLL = 3; // frames the device holds, about 100 ms
constexpr auto STALL = std::chrono::seconds(1);

constexpr uint8_t BLACK[4] = { 128, 16, 128, 16 };
char const *const DUMP_NAME = "dump";

/** The file for the dump device, or null */
char const *dump_path()
{
	char const *const path = std::getenv("BVE_DECKLINK_DUMP");
	return path && *path ? path : nullptr;
}

std::mutex s_print;

/** One line on stdout, at once: a pipe is fully buffered */
void say(std::string const &line)
{
	std::lock_guard const lock(s_print);
	std::fputs((line + "\n").c_str(), stdout);
	std::fflush(stdout);
}

void fill_black(uint8_t *frame)
{
	for (size_t i = 0; i < FRAME_BYTES; i += 4)
		std::memcpy(frame + i, BLACK, 4);
}

// Rec. 601 in studio range, 16 to 235 for luma. Each pair of pixels shares its chroma, from their sum.
void convert(uint8_t const *rgba, uint8_t *uyvy)
{
	for (size_t i = 0; i < size_t(WIDTH) * HEIGHT; i += 2, rgba += 8, uyvy += 4)
	{
		int const r0 = rgba[0], g0 = rgba[1], b0 = rgba[2];
		int const r1 = rgba[4], g1 = rgba[5], b1 = rgba[6];
		int const r = r0 + r1, g = g0 + g1, b = b0 + b1;
		uyvy[0] = uint8_t(128 + ((-38 * r - 74 * g + 112 * b + 256) >> 9));
		uyvy[1] = uint8_t(16 + ((66 * r0 + 129 * g0 + 25 * b0 + 128) >> 8));
		uyvy[2] = uint8_t(128 + ((112 * r - 94 * g - 18 * b + 256) >> 9));
		uyvy[3] = uint8_t(16 + ((66 * r1 + 129 * g1 + 25 * b1 + 128) >> 8));
	}
}

// COM is set up per thread. All threads that call the API here join the multithreaded apartment; the DeckLink's own
// threads call back.
void join_com()
{
#if defined(_WIN32)
	thread_local bool const com = SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
	(void)com;
#endif
}

IDeckLinkIterator *create_iterator()
{
	join_com();
	return CreateDeckLinkIteratorInstance();
}

std::string display_name(IDeckLink *device)
{
	std::string result;
#if defined(_WIN32)
	BSTR name = nullptr;
	if (device->GetDisplayName(&name) != S_OK || !name)
		return result;
	int const size = WideCharToMultiByte(CP_UTF8, 0, name, -1, nullptr, 0, nullptr, nullptr);
	if (size > 1)
	{
		result.resize(size - 1);
		WideCharToMultiByte(CP_UTF8, 0, name, -1, result.data(), size, nullptr, nullptr);
	}
	SysFreeString(name);
#elif defined(__APPLE__)
	CFStringRef name = nullptr;
	if (device->GetDisplayName(&name) != S_OK || !name)
		return result;
	char buffer[256];
	if (CFStringGetCString(name, buffer, sizeof(buffer), kCFStringEncodingUTF8))
		result = buffer;
	CFRelease(name);
#else
	char const *name = nullptr;
	if (device->GetDisplayName(&name) != S_OK || !name)
		return result;
	result = name;
	std::free(const_cast<char *>(name));
#endif
	return result;
}

bool same_iid(REFIID a, REFIID b)
{
#if defined(_WIN32)
	return IsEqualIID(a, b);
#else
	return std::memcmp(&a, &b, sizeof(a)) == 0;
#endif
}

/** The newest picture from the app, which every device frame shows */
struct Picture
{
	std::mutex mutex;
	std::vector<uint8_t> latest = std::vector<uint8_t>(FRAME_BYTES);
	bool fresh = false;
	unsigned repeats = 0; // device frames that showed a picture again
	unsigned dropped = 0; // pictures that a newer one replaced before the device showed them

	Picture() { fill_black(latest.data()); }

	/** Swaps in a converted picture; the old one comes back in `next` */
	void put(std::vector<uint8_t> &next)
	{
		std::lock_guard const lock(mutex);
		latest.swap(next);
		if (fresh)
			dropped++;
		fresh = true;
	}

	/** Copies the newest picture for the device to show next */
	void take(uint8_t *to)
	{
		std::lock_guard const lock(mutex);
		std::memcpy(to, latest.data(), FRAME_BYTES);
		if (!fresh)
			repeats++;
		fresh = false;
	}
};

Picture s_picture;

class Output
{
public:
	virtual ~Output() = default;
	/** When the device last took a frame, in steady-clock milliseconds */
	std::atomic<int64_t> tick{ now() };

	static int64_t now()
	{
		return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
	}
};

class CardOutput : public Output, public IDeckLinkVideoOutputCallback
{
public:
	std::string open(std::string const &name)
	{
		IDeckLinkIterator *const iterator = create_iterator();
		if (!iterator)
			return "No DeckLink driver";
		IDeckLink *candidate = nullptr;
		while (iterator->Next(&candidate) == S_OK)
		{
			if (!m_device && display_name(candidate) == name)
				m_device = candidate;
			else
				candidate->Release();
		}
		iterator->Release();
		if (!m_device)
			return "No DeckLink called " + name;

		if (m_device->QueryInterface(IID_IDeckLinkOutput, reinterpret_cast<void **>(&m_output)) != S_OK)
		{
			m_output = nullptr;
			return name + " has no output";
		}
#if defined(_WIN32)
		BOOL supported = FALSE;
#else
		bool supported = false;
#endif
		if (m_output->DoesSupportVideoMode(bmdVideoConnectionUnspecified, bmdModeNTSC, bmdFormat8BitYUV, bmdNoVideoOutputConversion,
				bmdSupportedVideoModeDefault, nullptr, &supported) != S_OK || !supported)
			return name + " can't play NTSC";
		if (m_output->EnableVideoOutput(bmdModeNTSC, bmdVideoOutputFlagDefault) != S_OK)
			return name + " is busy. Another program may be using it.";
		m_enabled = true;

		for (unsigned i = 0; i < PREROLL; i++)
		{
			void *bytes = nullptr;
			if (m_output->CreateVideoFrame(WIDTH, HEIGHT, ROW_BYTES, bmdFormat8BitYUV, bmdFrameFlagDefault, &m_frames[i]) != S_OK)
			{
				m_frames[i] = nullptr;
				return "Couldn't make frames on " + name;
			}
			m_frames[i]->GetBytes(&bytes);
			m_bytes[i] = static_cast<uint8_t *>(bytes);
			s_picture.take(m_bytes[i]);
		}

		m_output->SetScheduledFrameCompletionCallback(this);
		{
			std::lock_guard const lock(m_mutex);
			for (unsigned i = 0; i < PREROLL; i++)
				schedule(m_frames[i]);
		}
		if (m_output->StartScheduledPlayback(0, TIME_SCALE, 1.0) != S_OK)
			return "Couldn't start playback on " + name;
		m_playing = true;
		tick = now();
		return std::string();
	}

	~CardOutput() override
	{
		{
			std::lock_guard const lock(m_mutex);
			m_stopping = true;
		}
		if (m_output)
		{
			if (m_playing)
				m_output->StopScheduledPlayback(0, nullptr, 0);
			m_output->SetScheduledFrameCompletionCallback(nullptr);
			if (m_enabled)
				m_output->DisableVideoOutput();
		}
		for (auto *frame : m_frames)
			if (frame)
				frame->Release();
		if (m_output)
			m_output->Release();
		if (m_device)
			m_device->Release();
	}

	// The device hands back each frame once it's been shown. It gets the newest picture and goes back in the queue, so the
	// device always holds PREROLL frames.
	HRESULT STDMETHODCALLTYPE ScheduledFrameCompleted(IDeckLinkVideoFrame *frame, BMDOutputFrameCompletionResult result) override
	{
		std::lock_guard const lock(m_mutex);
		tick = now();
		if (m_stopping || result == bmdOutputFrameFlushed)
			return S_OK;
		for (unsigned i = 0; i < PREROLL; i++)
			if (m_frames[i] == frame)
			{
				s_picture.take(m_bytes[i]);
				schedule(m_frames[i]);
			}
		return S_OK;
	}

	HRESULT STDMETHODCALLTYPE ScheduledPlaybackHasStopped() override { return S_OK; }

	// The object belongs to this program, so the count is only for the API's sake
	HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, LPVOID *object) override
	{
		if (same_iid(iid, IID_IDeckLinkVideoOutputCallback))
		{
			*object = static_cast<IDeckLinkVideoOutputCallback *>(this);
			return S_OK;
		}
		*object = nullptr;
		return E_NOINTERFACE;
	}
	ULONG STDMETHODCALLTYPE AddRef() override { return 1; }
	ULONG STDMETHODCALLTYPE Release() override { return 1; }

private:
	// With the lock held
	void schedule(IDeckLinkMutableVideoFrame *frame)
	{
		m_output->ScheduleVideoFrame(frame, m_time, FRAME_DURATION, TIME_SCALE);
		m_time += FRAME_DURATION;
	}

	std::mutex m_mutex;
	IDeckLink *m_device = nullptr;
	IDeckLinkOutput *m_output = nullptr;
	IDeckLinkMutableVideoFrame *m_frames[PREROLL]{};
	uint8_t *m_bytes[PREROLL]{};
	BMDTimeValue m_time = 0;
	bool m_enabled = false;
	bool m_playing = false;
	bool m_stopping = false;
};

// Writes each frame the device would show to a file, on the device's schedule, so a machine without one can test the
// timing and the conversion
class DumpOutput : public Output
{
public:
	std::string open(char const *path)
	{
		m_file = std::fopen(path, "wb");
		if (!m_file)
			return std::string("Couldn't write ") + path;
		m_thread = std::thread(&DumpOutput::run, this);
		return std::string();
	}

	~DumpOutput() override
	{
		m_stopping = true;
		if (m_thread.joinable())
			m_thread.join();
		if (m_file)
			std::fclose(m_file);
	}

private:
	void run()
	{
		std::vector<uint8_t> frame(FRAME_BYTES);
		auto const start = std::chrono::steady_clock::now();
		for (int64_t n = 1; !m_stopping; n++)
		{
			std::this_thread::sleep_until(start + std::chrono::nanoseconds(n * 100'100'000 / 3));
			if (m_stopping)
				return;
			s_picture.take(frame.data());
			std::fwrite(frame.data(), 1, FRAME_BYTES, m_file);
			std::fflush(m_file);
			tick = now();
		}
	}

	std::FILE *m_file = nullptr;
	std::thread m_thread;
	std::atomic<bool> m_stopping{ false };
};

struct Listing
{
	bool driver = false;
	std::vector<std::string> names;
};

Listing devices()
{
	Listing result;
	if (IDeckLinkIterator *const iterator = create_iterator())
	{
		result.driver = true;
		IDeckLink *device = nullptr;
		while (iterator->Next(&device) == S_OK)
		{
			IDeckLinkOutput *output = nullptr;
			if (device->QueryInterface(IID_IDeckLinkOutput, reinterpret_cast<void **>(&output)) == S_OK)
			{
				result.names.push_back(display_name(device));
				output->Release();
			}
			device->Release();
		}
		iterator->Release();
	}
	if (dump_path())
		result.names.push_back(DUMP_NAME);
	return result;
}

// Names go last, because they can have spaces
void report()
{
	Listing const found = devices();
	if (!found.driver && found.names.empty())
		return say("BVE_DECKLINK_NODRIVER");
	for (std::string const &name : found.names)
		say("BVE_DECKLINK_DEVICE " + name);
	say("BVE_DECKLINK_DEVICES " + std::to_string(found.names.size()));
}

std::mutex s_output_mutex;
std::unique_ptr<Output> s_output;

// With s_output_mutex held
void close_output()
{
	if (!s_output)
		return;
	s_output.reset();
	unsigned repeats, dropped;
	{
		std::lock_guard const lock(s_picture.mutex);
		repeats = s_picture.repeats;
		dropped = s_picture.dropped;
	}
	say("DeckLink: closed, " + std::to_string(repeats) + " frames repeated, " + std::to_string(dropped) + " frames dropped");
}

void open_output(std::string const &name)
{
	std::lock_guard const lock(s_output_mutex);
	close_output();
	{
		std::lock_guard const picture(s_picture.mutex);
		s_picture.repeats = s_picture.dropped = 0;
	}
	std::string error;
	if (dump_path() && name == DUMP_NAME)
	{
		auto dump = std::make_unique<DumpOutput>();
		error = dump->open(dump_path());
		s_output = std::move(dump);
	}
	else
	{
		auto card = std::make_unique<CardOutput>();
		error = card->open(name);
		s_output = std::move(card);
	}
	if (!error.empty())
	{
		s_output.reset();
		return say("BVE_DECKLINK_ERROR " + error);
	}
	say("BVE_DECKLINK_ON " + name);
}

void command(std::string const &text)
{
	if (text == "decklink list")
		report();
	else if (text == "decklink off")
	{
		std::lock_guard const lock(s_output_mutex);
		close_output();
		say("BVE_DECKLINK_OFF");
	}
	else if (text.rfind("decklink ", 0) == 0 && text.size() > 9)
		open_output(text.substr(9));
	else
		say("BVE_DECKLINK_ERROR Unknown command: " + text);
}

// A device that stops taking frames is closed, so the app can say so
void watch(std::atomic<bool> const &done)
{
	join_com();
	while (!done)
	{
		std::this_thread::sleep_for(std::chrono::milliseconds(250));
		std::lock_guard const lock(s_output_mutex);
		if (s_output && Output::now() - s_output->tick > std::chrono::duration_cast<std::chrono::milliseconds>(STALL).count())
		{
			close_output();
			say("BVE_DECKLINK_ERROR The DeckLink stopped taking frames");
		}
	}
}

bool read_all(void *to, size_t size)
{
	return std::fread(to, 1, size, stdin) == size;
}

uint32_t u32(uint8_t const *p) { return p[0] | p[1] << 8 | p[2] << 16 | uint32_t(p[3]) << 24; }
uint16_t u16(uint8_t const *p) { return uint16_t(p[0] | p[1] << 8); }

} // anonymous namespace

int main(int argc, char **argv)
{
#if defined(_WIN32)
	_setmode(_fileno(stdin), _O_BINARY); // or Windows changes the frames' bytes
#endif
	join_com();
	if (std::getenv("BVE_DECKLINK_LIST") || (argc > 1 && std::strcmp(argv[1], "--list") == 0))
	{
		report();
		return 0;
	}

	std::atomic<bool> done{ false };
	std::thread watchdog(watch, std::cref(done));
	std::vector<uint8_t> rgba(RGBA_BYTES), next(FRAME_BYTES);
	int status = 0;
	for (uint8_t header[16]; read_all(header, sizeof(header));)
	{
		uint32_t const length = u32(header + 4);
		if (std::memcmp(header, "BVDF", 4) == 0 && length == RGBA_BYTES && u16(header + 8) == WIDTH && u16(header + 10) == HEIGHT)
		{
			if (!read_all(rgba.data(), RGBA_BYTES))
				break;
			convert(rgba.data(), next.data());
			s_picture.put(next);
		}
		else if (std::memcmp(header, "BVDC", 4) == 0 && length <= MAX_COMMAND)
		{
			std::string text(length, '\0');
			if (!read_all(text.data(), length))
				break;
			command(text);
		}
		else
		{
			say("BVE_DECKLINK_ERROR Bad data on stdin");
			status = 2;
			break;
		}
	}
	done = true;
	watchdog.join();
	std::lock_guard const lock(s_output_mutex);
	bool const playing = s_output != nullptr;
	close_output();
	if (playing && status == 0)
		say("BVE_DECKLINK_OFF");
	return status;
}
