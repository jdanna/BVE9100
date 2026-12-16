#pragma once
#include "rs422.h"
#include <array>
#include <cmath>
#include <cstdlib>
#include <functional>

// Replies start with the result code the host dispatches on: 0x04 = command completed, 0x02 = data message
// (also the format of periodic-slot replies).
// Behaviour common to every IDC (the sub-CPU on an RS-422 board): board-internal messages (type 0x02,
// command 0x09 = status/version) are answered here; device commands go to the subclass.
// Replies echo the command byte with 0x10 added (09 00 -> 19 00, 61 20 -> 71 20).
class IdcDevice : public SerialPeer {
public:
    explicit IdcDevice(uint16_t type) : type_(type) {}
    std::vector<uint8_t> request(const std::vector<uint8_t>& msg) override;
    uint16_t idc_type() const { return type_; }
protected:
    // msg = [type, len, cmd, sub, data...]; return the reply without checksum, or {} for no answer
    virtual std::vector<uint8_t> device_request(const std::vector<uint8_t>& msg) { return {}; }
    uint16_t type_;
};

// What a switcher and a mixer of a type that can "learn" have in common: the status poll, the editor's questions about
// effects set on the device's own panel, and the events stored with SWMEM or MXMEM, which the editor sends as one list
// before the roll and starts with the edit. What an event's payload means is up to the menus (tools/mkdlg.py).
class LearnPort {
public:
    enum Action { TRANS = 1, SOURCE = 2 };                        // payload byte 1, as in tools/mkdlg.py
    struct Event { int64_t frame; int rate; uint8_t what, bank, value; };     // edit timeline frame, rate in frames
    std::vector<uint8_t> reply(const std::vector<uint8_t>& msg);              // empty: not one of these commands
    std::vector<Event> due(double timeline, bool running);                    // the events to run now, in order
    bool active() const { return state_ == RUNNING; }
    bool ready() const { return state_ == READY; }
private:
    void start(int64_t in, int64_t out);
    std::vector<uint8_t> list_;                                   // as sent
    std::vector<Event> events_; size_t next_ = 0; int64_t out_ = 0;
    enum : uint8_t { IDLE = 0, READY = 0x20, RUNNING = 0x40 };   // as the editor wants it in the status reply
    uint8_t state_ = IDLE;
    uint8_t busy_ = 0; int busy_polls_ = 0;
};

// Experimental probe: answers only the status poll with a configurable type word (BVE_IDC_TYPE=hex)
class IdcProbe : public IdcDevice {
public:
    IdcProbe() : IdcDevice((uint16_t)strtoul(getenv("BVE_IDC_TYPE") ? getenv("BVE_IDC_TYPE") : "1001", nullptr, 16)) {}
    const char* kind() const override { return "probe"; }
};

// Virtual VTR behind a VTR IDC. Transport model with Sony-style status bits and a timecode counter;
// the IDC message set is being reverse-engineered (commands mirror Sony 9-pin: 61 20 = status sense,
// replies add 0x10 to the command byte).
class VirtualVtr : public IdcDevice {
public:
    enum Mode { STOP, PLAY, FF, REW, STILL, JOG, SHUTTLE, VAR, REC, EJECTED };
    explicit VirtualVtr(uint16_t type = 0x3001);
    const char* kind() const override { return "vtr"; }
    void advance(double seconds) override;
    std::string status_json() const override;
    bool control(const std::string& cmd, const std::string& arg) override;
    // timecode as frames (NTSC)
    int64_t frames() const { return (int64_t)pos_; }
    std::string tc_string() const;
    // for EditLog (src/edit_log.h)
    Mode mode() const { return mode_; }
    double position() const { return pos_; }
    double speed() const { return speed_; }
    bool in_edit() const { return rolled_; }                              // rolling in an edit sequence, ...
    int64_t edit_offset() const { return (int64_t)edit_in_ - rec_in_; }   // ... this far ahead of the recorder's tape
    uint64_t recordings() const { return rec_n_; }
    double rec_from() const { return rec_from_; }
    double rec_to() const { return rec_to_; }
    int rec_tracks() const { return rec_tracks_; }
    bool rec_manual() const { return rec_manual_; }
    struct TrackChange { int64_t at; int tracks; };
    const std::vector<TrackChange>& track_changes() const { return track_changes_; }   // of this recording, first = at its start
    // Tracks of the edit being recorded, read from the editor (set by Machine): the editor's track byte, V = 0x04,
    // A1-A4 = 0x08 / 0x10 / 0x20 / 0x40; -1 = unknown. The edit preset sent to the deck does not carry them.
    std::function<int()> edit_tracks;
    // The editor's FRAME CONTROL MODE (INIT MENU 1), given to the recorder only: its tape has that timecode unless told
    // otherwise (control "df"). The players' tapes are non-drop.
    std::function<bool()> editor_drop;
protected:
    std::vector<uint8_t> device_request(const std::vector<uint8_t>& msg) override;
    std::vector<uint8_t> status_bytes() const;
    Mode mode_ = STOP;
    double pos_ = 30 * 3600;     // tape position in frames (starts at 01:00:00:00)
    double speed_ = 0;           // frames per frame (1.0 = play)
    bool tape_ = true, standby_ = true, servo_ = false;
    double fps_ = 30000.0 / 1001.0;
    std::vector<uint8_t> last_cmd_;
    void cue_to(double frame);
    void set_drop(bool on);
    bool drop_ = false, drop_auto_ = true;
    bool cueing_ = false; double cue_target_ = 0;
    bool cued_ = false; int cued_code_ = 0x10;      // servo-block code while parked at a cue point (ready)
    bool end_after_ = false;                       // AUTO REC: 23 01 has come, the deck ends after the post-roll
    bool start_early_ = false;                     // AUTO REC: the start came while this deck was still cueing
    struct Cue { uint32_t rec_in, rec_out, rec_end, edit_in; };
    std::vector<Cue> list_;                        // AUTO REC: the edits this deck has yet to run in this pass (40 30)
    bool in_list_ = false;                         // one of them is loaded
    void next_in_list();
    void end_edit();
    uint8_t cue_mode_ = 0x14;                      // the edit's cue command, 22 14 or 22 20: AUTOX looks for it in the status
    bool rolled_ = false, edit_done_ = false, rec_armed_ = false, synced_ = false;
    uint8_t preset_ = 0;          // last edit preset byte (42 06): bit 7 = recorder armed, low bits = tracks
    // recordings, for outside clients: number, tape frames from / to (-1 while still
    // recording), the tracks (edit_tracks bits; all for a manual REC) and whether it was a manual REC rather than an edit
    uint64_t rec_n_ = 0; double rec_from_ = 0, rec_to_ = 0; uint8_t rec_tracks_ = 0; bool rec_manual_ = false;
    void rec_start(double at, bool manual) {
        int t = manual || !edit_tracks ? -1 : edit_tracks();
        rec_n_++; rec_from_ = at; rec_to_ = -1; rec_tracks_ = t < 0 ? 0x7c : (uint8_t)(t & 0x7c); rec_manual_ = manual;
        track_changes_.assign(1, {(int64_t)std::llround(at), manual || !enabled_ ? rec_tracks_ : enabled_});
    }
    void rec_stop(double at) { if (rec_to_ < 0) rec_to_ = at; }
    // tracks being recorded: the editor enables them with a timed event (10) before the record-on event, and again where
    // the video of a split edit comes in; 0 = not told
    int enabled_ = 0; std::vector<TrackChange> track_changes_;
    struct Event { uint32_t frame; uint8_t action; uint8_t data = 0; bool done = false; };
    std::vector<Event> events_;
    uint32_t edit_in_ = 0, rec_in_ = 0, rec_out_ = 0, rec_end_ = 0, preroll_ = 150;
    // Edit timeline: counted in the recorder's timecode. A deck at pos_ stands at pos_ - edit_in_ + rec_in_ on it
    // (each deck gets its own in point with 40 05 and the recorder's with 40 01), so decks parked one pre-roll
    // before their in points all sit at the same timeline position and roll together.
    double timeline_ = 0;
    double timeline_pos() const { return pos_ + beyond_ - (double)edit_in_ + (double)rec_in_; }
    // The ends of the tape (control "limits <first> <last>"): the deck goes no further, as at the ends of a real tape. A cue
    // beyond an end lands on it; play, wind, shuttle, jog and GO TO stop there. A deck that rolls in an edit holds its picture
    // at the end, and beyond_ counts on the frames it would have played, so that the edit's timeline goes on.
    bool limited_ = false; double first_ = 0, last_ = 0, beyond_ = 0;
    bool held_ = false;                            // rolling in an edit, held at an end
    double clamp(double f) const { return limited_ ? std::min(std::max(f, first_), last_) : f; }
    void hold();                                   // pos_ went past an end: back to it, and stop
};

// Virtual video switcher behind a SW'ER IDC (IDC type 0x1xxx). The editor drives it with live crosspoint commands
// (MONITOR SELECT = PGM: 21 40 ...) and, for each preview / edit, a list of timed events on the edit timeline that
// the IDC runs itself once the timeline is started with 40 00 (as the VTR IDCs do): crosspoint events (41 40, with
// the transition type), transition starts (41 50, rate in fields) and wipe patterns (41 60). See docs/rs422-idc.md.
// Every take (cut or transition start) bumps take_, so an outside client polling /devices can
// follow each one.
class VirtualSwitcher : public IdcDevice {
public:
    explicit VirtualSwitcher(uint16_t type = 0x1041) : IdcDevice(type) {}
    const char* kind() const override { return "switcher"; }
    void advance(double seconds) override;
    std::string status_json() const override;
    bool control(const std::string& cmd, const std::string& arg) override;
    // for EditLog (src/edit_log.h): every take since it last looked; event = its frame on the edit timeline, -1 = live
    struct TakeRecord { int64_t event; int type, from, to, frames; };
    uint64_t takes() const { return take_; }
    std::vector<TakeRecord>& take_queue() { return take_queue_; }
    int program() const { return pgm_; }
    // The key over the program (fill from crosspoint `src`, 0 = off to 1 = on) and the fade of the whole picture to and
    // from black (1 = full). A change takes `frames`; 0 = at once.
    enum Part { KEY, LEVEL };
    struct KeyRecord { int64_t event; Part part; int src; double from, to; int frames; };
    uint64_t key_changes() const { return key_changes_; }
    std::vector<KeyRecord>& key_queue() { return key_queue_; }
    int key_source() const { return key_src_; }
    double part(Part p) const { return parts_[p].now(); }
protected:
    std::vector<uint8_t> device_request(const std::vector<uint8_t>& msg) override;
    struct Ramp {
        double from = 0, to = 0, pos = 0; int frames = 0;
        double now() const { return frames ? from + (to - from) * pos / frames : to; }
    };
    Ramp parts_[2] = {{}, {1, 1, 0, 0}};
    int key_src_ = 0;
    bool dsk_ = false;                 // the downstream key: the desktop app keys AX1 after the switcher (KEY ON)
    uint64_t key_changes_ = 0;
    std::vector<KeyRecord> key_queue_;
    void move(Part p, double to, int frames);
    void run(const LearnPort::Event& e);                          // an event of SWMEM
    bool preset_set_ = false;                                     // the preset bus has been set for this run of them
    void clear_key() { move(KEY, 0, 0); move(LEVEL, 1, 0); }
    // The panel as SWMEM learns it (event 0: 2E, "read your setting", at the first STOR ED of an edit's events) and puts
    // it back before the events run (2C 00): the buses, the next transition, the key and the fade to black. An E-FILE
    // register of the switcher, numbered as the editor gives it.
    struct Panel { int pgm, pst, trans, rate, pattern, key_src; double key, level; bool dsk; };
    std::vector<std::pair<int, Panel>> registers_;
    Panel panel() const;
    void recall(const Panel& p);
    // The panel was put back for the events of this preview or edit: the edit's own cuts then leave the preset bus as the
    // panel had it, for SWMEM's CUT and MIX. Otherwise a cut puts the old program there
    bool panel_ = false;
    // The key and the fade to black are the edit's own (a KEY edit, 41 40 with a key): its next crosspoint without a key
    // takes them off again. Those of SWMEM, of a panel put back and of the remote "key" stay until changed
    bool edit_key_ = false;
    std::vector<TakeRecord> take_queue_;
    int64_t event_frame_ = -1;         // frame of the timed event being run
    // cut (type 0) or start a transition to crosspoint `to`; a cut puts the old program on the preset bus unless !flip
    void take(int to, int type, int frames, const char* why, bool flip = true);
    LearnPort learn_;
    int pgm_ = 1, pst_ = 2;            // program / preset bus crosspoints
    int trans_ = 0;                    // transition type of the next take: 0 cut, 4 mix, 8 wipe (editor's codes)
    int rate_ = 30;                    // transition rate in frames
    int pattern_ = 0;                  // wipe pattern
    int snapshot_ = -1;                // last recalled switcher memory (E-FILE register), -1 none
    int stored_ = -1;                  // last stored one
    // transition in progress: from pgm_ to trans_to_, trans_pos_ frames of trans_len_
    bool in_trans_ = false; int trans_to_ = 0; double trans_pos_ = 0, trans_len_ = 0;
    uint64_t take_ = 0; int take_type_ = 0, take_frames_ = 0, take_from_ = 0, take_to_ = 0;
    // timed events of the current preview / edit
    struct Event { uint32_t frame; uint8_t kind; std::vector<uint8_t> data; bool done = false; };
    std::vector<Event> events_;
    bool running_ = false; double timeline_ = 0;
    double fps_ = 30000.0 / 1001.0;
    std::vector<std::vector<uint8_t>> log_;   // last commands seen (for /devices)
    std::string last_event_;
};

// Virtual audio mixer behind an audio mixer IDC (type 0x1200), assigned to MIXER1. The editor switches its four channels
// A1-A4 (the record tracks) live (21 41) and with timed events on the edit timeline, as it does the switcher:
// crosspoints of the program (41 41) and preset (41 43) buses, one per channel, and crossfades (41 51, rate in fields).
// A crosspoint message also carries a routing word: per channel one nibble with the source tracks it takes (8 = A1 ...
// 1 = A4, 8421 = straight). Crosspoint events are sent one frame ahead of the edit point; they act at the edit point.
// Faders, mutes and the patch of each deck's tracks belong to the mixer itself: they are set from outside
// (POST /devices/<port>), not by the editor. See docs/rs422-idc.md.
class VirtualMixer : public IdcDevice {
public:
    static const int CHANNELS = 4;
    static const int PORTS = 28;
    struct Bus {                                  // what each channel takes: crosspoint (0 = nothing) and source tracks
        std::array<int, CHANNELS> src{};
        uint16_t route = 0x8421;
        bool operator==(const Bus& o) const { return src == o.src && route == o.route; }
    };
    struct Levels {
        std::array<double, CHANNELS> fader{};                 // dB
        std::array<bool, CHANNELS> mute{};
        std::array<uint16_t, PORTS> patch;                    // per deck port: the deck tracks feeding A1-A4, as a routing word
        Levels() { patch.fill(0x8421); }
        bool operator==(const Levels& o) const { return fader == o.fader && mute == o.mute && patch == o.patch; }
    };
    explicit VirtualMixer(uint16_t type = 0x1A00) : IdcDevice(type) { pgm_.src.fill(1); pst_.src.fill(1); }
    const char* kind() const override { return "mixer"; }
    void advance(double seconds) override;
    std::string status_json() const override;
    bool control(const std::string& cmd, const std::string& arg) override;
    static std::string json(const Bus& b);        // members without braces
    std::string json(const Levels& l) const;
    void set_decks(std::vector<char> ports) { decks_ = std::move(ports); }    // whose patches to list
    // for EditLog (src/edit_log.h): as for the switcher
    struct TakeRecord { int64_t event; Bus from, to; int frames; };
    uint64_t takes() const { return take_; }
    std::vector<TakeRecord>& take_queue() { return take_queue_; }
    const Bus& program() const { return pgm_; }
    const Levels& levels() const { return levels_; }
protected:
    std::vector<uint8_t> device_request(const std::vector<uint8_t>& msg) override;
    static void set_bus(Bus& b, const uint8_t* d, size_t n);      // A1-A4 crosspoints, routing word (optional)
    void take(const Bus& to, int frames, int64_t event);
    void run(const std::vector<LearnPort::Event>& events);        // events of MXMEM
    bool preset_set_ = false;
    LearnPort learn_;
    Bus pgm_, pst_, trans_to_;
    Levels levels_;
    std::vector<char> decks_;
    bool in_trans_ = false; double trans_pos_ = 0, trans_len_ = 0;
    uint64_t take_ = 0; std::vector<TakeRecord> take_queue_;
    struct Event { uint32_t frame; uint8_t kind; std::vector<uint8_t> data; bool done = false; };
    std::vector<Event> events_;
    bool running_ = false; double timeline_ = 0;
    double fps_ = 30000.0 / 1001.0;
};
