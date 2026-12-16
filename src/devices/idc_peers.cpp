#include "idc_peers.h"
#include <algorithm>
#include <cmath>
#include <cstring>

static uint32_t be32(const std::vector<uint8_t>& m, size_t i) {
    return i + 4 <= m.size() ? ((uint32_t)m[i] << 24) | ((uint32_t)m[i + 1] << 16) | ((uint32_t)m[i + 2] << 8) | m[i + 3] : 0;
}

std::vector<uint8_t> IdcDevice::request(const std::vector<uint8_t>& msg) {
    if (msg.size() < 3) return {};
    uint8_t cmd = msg[2], sub = msg.size() > 3 ? msg[3] : 0;
    if (msg[0] == 0x02 && cmd == 0x01) return {0x04, 0, 0x11, sub};                                  // IDC mode set: completed
    if (msg[0] == 0x02 && cmd == 0x09) {
        if (sub == 0x00) return {0x02, 0, 0x19, 0x00, (uint8_t)(type_ >> 8), (uint8_t)type_};      // device status/type
        if (sub == 0x01) return {0x02, 0, 0x19, 0x01, 0x01, 0x00};                                  // IDC version
        if (sub == 0x02) return {0x02, 0, 0x19, 0x02, 0x00, 0x00, 0x00, 0x00};
    }
    std::vector<uint8_t> r = device_request(msg);
    if (r.empty()) {
        std::string h; char b[4]; for (uint8_t x : msg) { snprintf(b, sizeof b, "%02x ", x); h += b; }
        LOGI("IDC %s (%s): unhandled %s\n", label.c_str(), kind(), h.c_str());
    }
    return r;
}

VirtualVtr::VirtualVtr(uint16_t type) : IdcDevice(type) {}

// Drop-frame timecode leaves out the numbers 00 and 01 in the first second of every minute but each tenth. A drop-frame
// tape's positions count its real frames: 01:00:00;00 is 107892, on a non-drop tape 108000.
static int64_t drop_to_label(int64_t f) {              // frames -> the number its timecode has when read as non-drop
    const int64_t tens = f / 17982, rest = f % 17982;
    return f + 18 * tens + (rest > 1 ? 2 * ((rest - 2) / 1798) : 0);
}
static int64_t label_to_drop(int64_t n) {
    const int64_t minutes = n / 1800;
    if (minutes % 10 && n % 1800 < 2) n += 2 - n % 1800;   // left out: the next one there is
    return n - 2 * (minutes - minutes / 10);
}

std::string VirtualVtr::tc_string() const {
    int64_t f = (int64_t)pos_; if (f < 0) f = 0;
    if (drop_) f = drop_to_label(f);
    char b[16]; snprintf(b, sizeof b, "%02d:%02d:%02d%c%02d", (int)(f / 108000) % 24, (int)(f / 1800) % 60, (int)(f / 30) % 60, drop_ ? ';' : ':', (int)(f % 30));
    return b;
}

// Another tape, as it were: the deck stays at the same timecode
void VirtualVtr::set_drop(bool on) {
    if (on == drop_) return;
    pos_ = (double)(on ? label_to_drop((int64_t)pos_) : drop_to_label((int64_t)pos_));
    drop_ = on;
    LOGI("IDC %s (vtr): %s timecode, at %s\n", label.c_str(), on ? "drop-frame" : "non-drop-frame", tc_string().c_str());
}

// Cue: wind at up to 50x toward the target, then park in STILL (as a Sony deck does after CUE UP)
void VirtualVtr::cue_to(double frame) {
    frame = clamp(frame);
    cue_target_ = frame; cueing_ = true; start_early_ = rolled_ = synced_ = edit_done_ = end_after_ = held_ = false; beyond_ = 0;
    mode_ = frame >= pos_ ? FF : REW;
    speed_ = frame >= pos_ ? 50 : -50;
}

// AUTO REC: cue to the next edit of the list. The edit timeline runs on if this is not the first one, and then the pre-roll
// is as long as the time left allows.
void VirtualVtr::next_in_list() {
    const bool first = !in_list_, ends = end_after_;
    const Cue c = list_.front();
    if (!first) timeline_ = timeline_pos();
    list_.erase(list_.begin());
    rec_in_ = c.rec_in; rec_out_ = c.rec_out; rec_end_ = c.rec_end; edit_in_ = c.edit_in;
    double preroll = preroll_ ? preroll_ : 150;
    if (!first) {
        const double left = (double)rec_in_ - timeline_ - std::fabs((double)edit_in_ - pos_) / 50 - 10;
        preroll = std::floor(std::max(0.0, std::min(preroll, left)));
    }
    cue_to((double)edit_in_ - preroll);
    in_list_ = true; start_early_ = !first; end_after_ = ends && !first;
    LOGI("IDC %s (vtr): cue to pre-roll point (in %u - %.0f)\n", label.c_str(), edit_in_, preroll);
}

// End of the edit's post-roll: the deck stops and reports "sequence ended"
// At an end of the tape (limits): a deck that winds or plays stops there, one in shuttle or jog stays in that mode, still.
// One that rolls in an edit shows the picture at the end and runs on in the edit (beyond_).
void VirtualVtr::hold() {
    const double to = clamp(pos_);
    if (rolled_) { beyond_ += pos_ - to; held_ = true; mode_ = STILL; speed_ = 0; }
    else if (mode_ == JOG || mode_ == SHUTTLE) speed_ = 0;
    else { if (mode_ == REC) rec_stop(to); mode_ = STOP; speed_ = 0; }
    if (!held_) LOGI("IDC %s (vtr): at the %s end of the tape, %s\n", label.c_str(), to <= first_ ? "first" : "last", tc_string().c_str());
    pos_ = to;
}

void VirtualVtr::end_edit() {
    LOGI("IDC %s (vtr): edit sequence end at %s\n", label.c_str(), tc_string().c_str());
    rolled_ = cued_ = cueing_ = synced_ = end_after_ = in_list_ = held_ = false; edit_done_ = true; beyond_ = 0;
    if (mode_ == REC) rec_stop(pos_);
    mode_ = STILL; speed_ = 0;
}

void VirtualVtr::advance(double seconds) {
    if (drop_auto_ && editor_drop && (mode_ == STOP || mode_ == STILL) && !cued_ && !synced_ && !edit_done_) set_drop(editor_drop());
    if (cued_ && synced_) {                              // waiting for the start time on the edit timeline
        timeline_ += seconds * fps_;
        if (timeline_ >= timeline_pos()) {
            LOGI("IDC %s (vtr): roll from %s\n", label.c_str(), tc_string().c_str());
            cued_ = false; synced_ = false; mode_ = PLAY; speed_ = 1; rolled_ = true;
        }
        return;
    }
    if (rolled_ && speed_ > 0) {                         // timed events of the edit sequence (recorder in/out)
        double next = pos_ + speed_ * seconds * fps_;
        for (auto& e : events_) {
            if (e.done || (double)e.frame > next) continue;
            e.done = true;
            if (e.action == 0x10) {                      // track enable: 40 | V 10 | A1-A4 01 02 04 08 -> the editor's track byte
                enabled_ = (e.data & 0x10 ? 0x04 : 0) | (e.data & 0x0F) << 3;
                if (mode_ == REC) track_changes_.push_back({(int64_t)e.frame, enabled_});
            }
            else if (e.action == 0x12 && rec_armed_) { mode_ = REC; rec_start(e.frame, false); LOGI("IDC %s (vtr): record on at %s\n", label.c_str(), tc_string().c_str()); }
            else if (e.action == 0x11 && mode_ == REC) { mode_ = PLAY; rec_stop(e.frame); LOGI("IDC %s (vtr): record off at %s\n", label.c_str(), tc_string().c_str()); }
        }
    }
    if (held_) beyond_ += seconds * fps_;              // held at an end of the tape: the edit runs on
    if (rolled_ && cue_mode_ == 0x20 && pos_ + beyond_ >= (double)edit_in_ + (double)(rec_end_ - rec_in_)) {
        if (!list_.empty()) { next_in_list(); return; }
        if (end_after_) { end_edit(); return; }
    }
    if (rolled_ && rec_end_ > rec_in_) {                 // safety: stop 10 s after the end of the post-roll if 23 01 never comes
        double stop_at = (double)edit_in_ + (double)(rec_end_ - rec_in_) + 300;
        if (pos_ + beyond_ + speed_ * seconds * fps_ >= stop_at) {
            pos_ = clamp(stop_at - beyond_); rolled_ = held_ = false; beyond_ = 0; edit_done_ = false; mode_ = STOP; speed_ = 0;
            LOGI("IDC %s (vtr): edit roll finished at %s\n", label.c_str(), tc_string().c_str());
            return;
        }
    }
    if (cueing_) {
        double step = 50 * seconds * fps_;
        timeline_ += seconds * fps_;
        if (std::fabs(cue_target_ - pos_) <= step) {
            pos_ = cue_target_; cueing_ = false; cued_ = true; mode_ = STILL; speed_ = 0;
            if (start_early_) synced_ = timeline_ < timeline_pos();
            return;
        }
        pos_ += cue_target_ > pos_ ? step : -step;
        return;
    }
    pos_ += speed_ * seconds * fps_;
    if (limited_ && (pos_ < first_ || pos_ > last_)) hold();
    if (pos_ < 0) { pos_ = 0; speed_ = 0; mode_ = STOP; }
    servo_ = (mode_ == PLAY || mode_ == REC);
}

static inline uint8_t bit(bool b, int n) { return b ? (uint8_t)(1 << n) : 0; }

// Sony 9-pin STATUS DATA layout (bytes 0..15)
std::vector<uint8_t> VirtualVtr::status_bytes() const {
    std::vector<uint8_t> s(16, 0);
    s[0] = bit(!tape_, 5);
    s[1] = bit(standby_, 7) | bit(mode_ == STOP, 5) | bit(mode_ == REW, 3) | bit(mode_ == FF, 2) | bit(mode_ == REC, 1) | bit(mode_ == PLAY || mode_ == REC, 0);
    s[2] = bit(servo_, 7) | bit(mode_ == SHUTTLE, 5) | bit(mode_ == JOG, 4) | bit(mode_ == VAR, 3) | bit(speed_ < 0, 2) | bit(mode_ == STILL, 1);
    return s;
}

std::vector<uint8_t> VirtualVtr::device_request(const std::vector<uint8_t>& m) {
    uint8_t cmd = m[2], sub = m.size() > 3 ? m[3] : 0;
    if (g_verbose >= 2 && cmd != 0x08 && cmd != 0x61) {
        std::string h; char b[4]; for (uint8_t x : m) { snprintf(b, sizeof b, "%02x ", x); h += b; }
        LOGD("IDC %s (vtr): <- %s(tc %s)\n", label.c_str(), h.c_str(), tc_string().c_str());
    }
    if (cmd == 0x08) {                                   // IDC poll 08 xx (device state)
        if (sub == 0x00) return {0x02, 0, 0x18, 0x00, 0x00, 0x00};
        return {0x02, 0, 0x18, sub, 0x00};
    }
    if (cmd == 0x61 && sub == 0x20) {
        // Periodic STATUS SENSE (installed by STRAPL in slot 2, every field): data byte = mask of blocks wanted.
        // Reply [02, len, 71, 20, mask, blocks...] parsed by STRAPL (FUN_c6022844) into a per-port 20-byte record
        // that MAIN draws on the reel line:
        //   bit0 timecode: type (bit7 = LTC, no '.' after the TC; bit6 = drop-frame tape: the editor then converts the
        //                  count, and every point it sends this deck, by drop-frame rules), TC = binary frame count (4 bytes, big-endian), user bits 4 bytes
        //   bit1 status:   [0xC0 = IDC talking to the deck + deck in REMOTE (0x80 alone -> LOCL/TOUT), +0x10 recording,
        //                  transport code (below)]
        //   bit2 search speed (tenths, bit 15 reverse, FFFF none), bit3 [servo group, play code 0x12, lock 0x20, extra], bit4 1 byte (unknown)
        uint8_t mask = m.size() > 4 ? m[4] : 0x1F;
        std::vector<uint8_t> r = {0x02, 0, 0x71, 0x20, mask};
        int64_t f = (int64_t)pos_; if (f < 0) f = 0;
        if (mask & 0x01) {
            r.push_back(drop_ ? 0xC0 : 0x80);
            uint32_t fc = (uint32_t)(f % (drop_ ? 2589408 : 2592000));     // timecode as a binary frame count, big-endian
            r.insert(r.end(), {(uint8_t)(fc >> 24), (uint8_t)(fc >> 16), (uint8_t)(fc >> 8), (uint8_t)fc});
            r.insert(r.end(), {0, 0, 0, 0});
        }
        if (mask & 0x02) {
            // transport code (MAIN's reel-line text): 04 STOP (05 standby off), 08 PLAY, 0C FF, 0D REW,
            // 10 forward var, 11 reverse var, 12 STILL, 14 JOG, 18 / 19 / 1A shuttle forward / reverse / still
            uint8_t t = 0x04;
            switch (mode_) {
                case PLAY: case REC: t = 0x08; break;
                case VAR: t = speed_ < 0 ? 0x11 : 0x10; break;
                case JOG: t = 0x14; break;
                case SHUTTLE: t = speed_ > 0 ? 0x18 : speed_ < 0 ? 0x19 : 0x1A; break;
                case STILL: t = 0x12; break;
                case FF: t = 0x0C; break;
                case REW: t = 0x0D; break;
                default: t = 0x04; break;
            }
            r.push_back((uint8_t)((tape_ ? 0xC0 : 0x80) | (mode_ == REC ? 0x10 : 0))); r.push_back(t);   // 0x10 = recording
        }
        if (mask & 0x04) {
            // search speed for the shuttle display: tenths of play speed, bit 15 = reverse; FFFF = none
            uint16_t v = 0xFFFF;
            if (mode_ == SHUTTLE) { int t10 = (int)std::lround(std::fabs(speed_) * 10); v = (uint16_t)(std::min(t10, 0x7FFF) | (speed_ < 0 ? 0x8000 : 0)); }
            r.push_back((uint8_t)(v >> 8)); r.push_back((uint8_t)v);
        }
        if (mask & 0x08) {
            // IDC edit-sequencer phase in the low nibble of the first byte (AUTOX waits on it): 2 = cueing (3rd byte
            // 08) or parked (10); 3 + code 14 = parked and locked to the start timeline sent with 40 00; 4 + code 14 =
            // rolling in sync and, after 23 01, sequence ended; 0 = idle; bit 3 = error. The code is that of the cue
            // command: 14 after 22 14 (PREVIEW, REC), 20 after 22 20 (AUTO REC).
            // In an AUTO REC pass it also looks for the 20 in phase 2, and drops a player that does not have it.
            const uint8_t cue_code = cue_mode_ == 0x20 ? 0x20 : 0x00;
            if (rolled_) r.insert(r.end(), {0x04, cue_mode_, 0x31, 0x00});                                        // rolling in sync on the edit timeline
            else if (edit_done_) r.insert(r.end(), {0x04, cue_mode_, 0x10, 0x00});                              // sequence ended (after 23 01)
            else if (cueing_) r.insert(r.end(), {0x02, cue_code, 0x08, 0x00});                                 // cue in progress (MAIN: CUE> / CUE<)
            else if (cued_ && synced_) r.insert(r.end(), {0x03, cue_mode_, 0x10, 0x00});                        // parked and locked to the start timeline
            else if (cued_) r.insert(r.end(), {0x02, cue_code, (uint8_t)cued_code_, 0x00});                   // parked at the cue point
            else r.insert(r.end(), {0x00, 0x00, 0x00, 0x00});
        }
        if (mask & 0x10) r.push_back(0);
        return r;
    }
    if (cmd == 0x61 && sub == 0x10) {
        // Device information (polled by STRAPL): data reply 71 10 + 24 bytes, copied into a per-port block
        // in CMNDB (0xD002DC6C + port*0x18). Byte 0 = Sony device type (0x20 0x25 = BVW-75 class, guess);
        // byte 22 sets per-port capability bitmaps (0xD002DF0C): bits 0 and 2, meaning unknown, and bit 3 = the deck takes
        // a list of jumps (40 32), with which AUTO REC runs consecutive edits of one player in one pass. This deck does
        // not: without the bit AUTO REC joins only edits of different players and cues again for the same one.
        std::vector<uint8_t> r = {0x02, 0, 0x71, 0x10, 0x20, 0x25};
        r.resize(4 + 24, 0);
        r[4 + 22] = 0x05;
        return r;
    }
    if (cmd == 0x22 && sub == 0x05 && m.size() >= 8) {   // CUE UP to a frame count (GO TO, preview/edit pre-roll)
        double target = (double)(((uint32_t)m[4] << 24) | ((uint32_t)m[5] << 16) | ((uint32_t)m[6] << 8) | m[7]);
        cue_mode_ = 0x14; list_.clear(); in_list_ = false;
        cue_to(target);
        last_cmd_ = m;
        return {0x04, 0, 0x32, sub};
    }
    if (cmd == 0x23 && sub != 0x10) {
        // Edit-sequence end: 23 01 at the end of the post-roll (deck stops, reports phase 4 / code 14 "sequence
        // ended"), then 23 00 releases the deck (idle). 23 00 alone (ALL STOP, failed wait) aborts the sequence.
        // After 22 20 (AUTO REC) 23 01 comes right after the start and means "end when the edit has run".
        if (sub == 0x01 && cue_mode_ == 0x20 && in_list_) end_after_ = true;
        else if (sub == 0x01 && (rolled_ || cued_ || synced_)) end_edit();
         else if (sub == 0x00) {
            if (rolled_ || cued_ || cueing_ || synced_) {
                LOGI("IDC %s (vtr): edit sequence aborted at %s\n", label.c_str(), tc_string().c_str());
                if (mode_ == REC) rec_stop(pos_);
                mode_ = STILL; speed_ = 0;
            }
            rolled_ = cued_ = cueing_ = synced_ = edit_done_ = end_after_ = in_list_ = held_ = false; list_.clear(); beyond_ = 0;
        }
        last_cmd_ = m;
        return {0x04, 0, 0x33, sub};
    }
    if (cmd == 0x60) {
        // Edit-sequencer senses; data replies 70 xx with the payload sizes from the host's template table
        // (CMNDB 0xD002E3A6): 70 00: 4, 70 01: 9, 70 02: 5, 70 03: 4, 70 04: 7, 70 10: 4, 70 20: 12 bytes.
        // AUTOX sends 60 03 to every parked deck before the start and stores the 4 bytes: the deck's position on
        // the edit timeline (recorder timecode), from which it works out the start time it sends with 40 00.
        // Answering the raw tape position breaks edits whose source and recorder in points differ: AUTOX then
        // counts the timeline in the player's timecode and expects the recorder to roll that much later.
        static const struct { uint8_t sub, n; } sizes[] = {{0x00,4},{0x01,9},{0x02,5},{0x03,4},{0x04,7},{0x10,4},{0x20,12}};
        std::vector<uint8_t> r = {0x02, 0, 0x70, sub};
        int n = 0; for (auto& z : sizes) if (z.sub == sub) n = z.n;
        uint32_t fc = (uint32_t)(int64_t)(sub == 0x03 ? timeline_pos() : pos_);
        if (n >= 4) r.insert(r.end(), {(uint8_t)(fc >> 24), (uint8_t)(fc >> 16), (uint8_t)(fc >> 8), (uint8_t)fc});
        while ((int)r.size() < 4 + n) r.push_back(0);
        last_cmd_ = m;
        return r;
    }
    if (cmd == 0x41 && sub == 0x01 && m.size() >= 10) {   // timed event: at frame <4 bytes> do <action> (10 = enable tracks, 12 = record on, 11 = record off)
        uint32_t f = ((uint32_t)m[4] << 24) | ((uint32_t)m[5] << 16) | ((uint32_t)m[6] << 8) | m[7];
        events_.push_back({f, m[8], m[9]});
        LOGI("IDC %s (vtr): event at frame %u action %02x\n", label.c_str(), f, m[8]);
        last_cmd_ = m;
        return {0x04, 0, 0x51, sub};
    }
    if (cmd == 0x42 && sub == 0x06 && m.size() >= 5) {  // edit preset: bit 7 = recorder armed (auto edit), low bits = tracks
        rec_armed_ = (m[4] & 0x80) != 0;
        preset_ = m[4];
        LOGI("IDC %s (vtr): edit preset %02x\n", label.c_str(), m[4]);
        events_.clear(); enabled_ = 0;
        last_cmd_ = m;
        return {0x04, 0, 0x52, sub};
    }
    if (cmd == 0x40 && m.size() >= 8) {                  // edit set-up from PREVIEW / AUTO EDIT: points as frame counts
        uint32_t v = ((uint32_t)m[4] << 24) | ((uint32_t)m[5] << 16) | ((uint32_t)m[6] << 8) | m[7];
        if (sub == 0x00 && cued_) {
            // Start timeline: where the edit timeline stands now (a few frames before the parked decks). It
            // advances one frame per frame; the deck rolls when it reaches the deck's parked timeline position.
            synced_ = true; timeline_ = (double)v;
            LOGI("IDC %s (vtr): start timeline %u, rolls in %.0f frames\n", label.c_str(), v, timeline_pos() - timeline_);
        }
        // AUTO REC runs consecutive edits in one pass and starts it when the first decks are parked: a player that
        // comes in later may still be cueing
        if (sub == 0x00 && cueing_ && cue_mode_ == 0x20) { start_early_ = true; timeline_ = (double)v; }
        if (sub == 0x05) edit_in_ = v;                   // this deck's in point (sent twice)
        else if (sub == 0x01) rec_in_ = v;               // recorder in point (sent twice)
        else if (sub == 0x02) rec_out_ = v;              // recorder out point
        else if (sub == 0x03) rec_end_ = v;              // recorder out + post-roll: where the decks stop
        else if (sub == 0x10) preroll_ = v;              // pre-roll in frames (150)
        else if (sub == 0x30 && m.size() >= 22) {        // AUTO REC: an edit's points in one message, for the list of this pass
            list_.push_back({be32(m, 6), be32(m, 10), be32(m, 14), be32(m, 18)});
            if (!in_list_) next_in_list();               // the first one: cue
        }
        last_cmd_ = m;
        return {0x04, 0, 0x50, sub};
    }
    if (cmd == 0x40 && sub == 0x31) {                    // AUTO REC: clear the list; the edit that is running goes on
        list_.clear();
        last_cmd_ = m;
        return {0x04, 0, 0x50, sub};
    }
    if (cmd == 0x23 && sub == 0x10 && m.size() >= 9) {   // AUTO REC: end the pass at this recorder frame, before an edit it cannot run
        const uint32_t end = be32(m, 5), post = rec_end_ - rec_out_;
        LOGI("IDC %s (vtr): edit sequence ends at recorder frame %u\n", label.c_str(), end);
        list_.clear();
        for (auto& e : events_) if (!e.done && e.action == 0x11 && e.frame > end) e.frame = end;
        if (rec_out_ > end) { rec_out_ = std::max(end, rec_in_); rec_end_ = rec_out_ + (rec_in_ < end ? post : 0); }
        if (in_list_ && rec_in_ >= end && !edit_done_) end_edit();   // its edit is among those left out
        last_cmd_ = m;
        return {0x04, 0, 0x33, sub};
    }
    if (cmd == 0x22 && sub == 0x20) {                    // AUTO REC: the edits come with 40 30
        cue_mode_ = 0x20; list_.clear(); in_list_ = false;
        last_cmd_ = m;
        return {0x04, 0, 0x32, sub};
    }
    if (cmd == 0x22 && sub == 0x14) {                    // cue to the pre-roll point of the edit set up with 40 xx
        cue_mode_ = 0x14; list_.clear(); in_list_ = false;
        double preroll = preroll_ ? preroll_ : 150;
        cue_to((double)edit_in_ - preroll);
        LOGI("IDC %s (vtr): cue to pre-roll point (in %u - %.0f)\n", label.c_str(), edit_in_, preroll);
        last_cmd_ = m;
        return {0x04, 0, 0x32, sub};
    }
    if (cmd == 0x20) {                                   // transport (IDC numbering, Sony 9-pin style)
        switch (sub) {
            case 0x00: control("stop", ""); break;
            case 0x01: control("play", ""); break;
            case 0x02: control("rec", ""); break;
            case 0x03: control("still", ""); break;
            case 0x06: control("ff", ""); break;
            case 0x07: control("rew", ""); break;
            case 0x10: case 0x11: case 0x12: case 0x20: {
                // search: 10 JOG (enter), 20 jog step of N frames, 11 variable speed (DMC / SLOW), 12 shuttle;
                // data = [direction 0x80 = reverse, magnitude]. Speeds use the Sony 9-pin curve
                // 10^(N/32 - 2) x play (N = 64 -> 1x), limited to 50x.
                bool rev = m.size() > 4 && (m[4] & 0x80);
                int n = m.size() > 5 ? m[5] : 0;
                cueing_ = cued_ = false;
                if (sub == 0x20) { mode_ = JOG; speed_ = 0; pos_ = clamp(pos_ + (rev ? -n : n)); if (pos_ < 0) pos_ = 0; break; }
                double v = n ? std::min(50.0, std::pow(10.0, n / 32.0 - 2.0)) : 0.0;
                mode_ = sub == 0x10 ? JOG : sub == 0x11 ? VAR : SHUTTLE;
                speed_ = rev ? -v : v;
                break;
            }
            default: LOGI("IDC %s (vtr): transport %02x not modelled\n", label.c_str(), sub); break;
        }
        last_cmd_ = m;
        return {0x04, 0, 0x30, sub};
    }
    // not understood yet: acknowledge with the reply command (cmd + 0x10) so the host carries on
    std::string h; char b[4]; for (uint8_t x : m) { snprintf(b, sizeof b, "%02x ", x); h += b; }
    LOGI("IDC %s (vtr): acked unknown %s\n", label.c_str(), h.c_str());
    last_cmd_ = m;
    return {0x04, 0, (uint8_t)(cmd + 0x10), sub};
}

std::string VirtualVtr::status_json() const {
    static const char* names[] = {"stop", "play", "ff", "rew", "still", "jog", "shuttle", "var", "rec", "ejected"};
    std::string tn;
    static const char* tnames[] = {"V", "A1", "A2", "A3", "A4"};
    for (int i = 0; i < 5; i++) if (rec_tracks_ & (0x04 << i)) { if (!tn.empty()) tn += " "; tn += tnames[i]; }
    char b[768];
    // frame: tape position in frames (30 per timecode second, played at 29.97 per second), with the fraction; df: the
    // tape has drop-frame timecode and frame counts its real frames (01:00:00;00 = 107892)
    // edit: the edit sequence this deck is in (armed = recorder armed by the edit preset, active = cueing / parked /
    // rolling, in / out = recorder in and out points); rec: the last recording (from / to in tape frames, to = -1 while
    // recording; tracks: V 0x04, A1-A4 0x08-0x40, also spelt out in "track_names"; now: those recording at this moment);
    // limits: the ends of the tape, null = none; end: the one the deck stands at, null = neither
    char lim[96] = "\"limits\":null,\"end\":null,";
    if (limited_) snprintf(lim, sizeof lim, "\"limits\":[%.0f,%.0f],\"end\":%s,", first_, last_,
                           pos_ <= first_ ? "\"first\"" : pos_ >= last_ ? "\"last\"" : "null");
    snprintf(b, sizeof b, "{\"kind\":\"vtr\",\"label\":\"%s\",\"mode\":\"%s\",\"tc\":\"%s\",\"df\":%s,\"frame\":%.2f,\"speed\":%.3f,\"tape\":%s,%s"
             "\"edit\":{\"armed\":%s,\"active\":%s,\"preset\":%u,\"in\":%u,\"out\":%u},"
             "\"rec\":{\"n\":%llu,\"from\":%.0f,\"to\":%.0f,\"tracks\":%u,\"track_names\":\"%s\",\"manual\":%s,\"now\":%d}}",
             label.c_str(), names[mode_], tc_string().c_str(), drop_ ? "true" : "false", pos_, speed_, tape_ ? "true" : "false", lim,
             rec_armed_ ? "true" : "false", (rolled_ || cued_ || cueing_ || synced_) ? "true" : "false", preset_, rec_in_, rec_out_,
             (unsigned long long)rec_n_, rec_from_, rec_to_, rec_tracks_, tn.c_str(), rec_manual_ ? "true" : "false",
             mode_ == REC && !track_changes_.empty() ? track_changes_.back().tracks : 0);
    return b;
}

bool VirtualVtr::control(const std::string& cmd, const std::string& arg) {
    if (cmd == "limits") {                               // the ends of the tape: limits <first frame> <last frame>, limits off
        double a = 0, b = 0;
        if (arg.empty() || arg == "off") { limited_ = false; return true; }
        if (sscanf(arg.c_str(), "%lf %lf", &a, &b) != 2 || b < a || a < 0) return false;
        limited_ = true; first_ = a; last_ = b;
        LOGI("IDC %s (vtr): tape from frame %.0f to %.0f\n", label.c_str(), a, b);
        if (cueing_) cue_target_ = clamp(cue_target_);
        else if (!rolled_ && !cued_ && !synced_ && (pos_ < first_ || pos_ > last_)) hold();   // a deck at rest goes to the end
        return true;
    }
    if (cmd == "df") {                                   // the tape's timecode: 1 drop-frame, 0 not, auto = as the editor is set
        if (mode_ == REC || rolled_ || (arg != "0" && arg != "1" && arg != "auto")) return false;
        drop_auto_ = arg == "auto";
        if (!drop_auto_) set_drop(arg == "1");
        return true;
    }
    if (mode_ == REC && cmd != "rec") rec_stop(pos_);
    else if (mode_ != REC && cmd == "rec") rec_start(pos_, true);
    cueing_ = false;
    if (cmd != "stop" && cmd != "still") cued_ = false;
    rolled_ = edit_done_ = synced_ = end_after_ = in_list_ = held_ = false; list_.clear(); beyond_ = 0;
    for (auto& e : events_) e.done = true;
    if (cmd == "cue") { cue_to(atof(arg.c_str())); return true; }
    if (cmd == "play") { mode_ = PLAY; speed_ = 1; standby_ = true; }
    else if (cmd == "rec") { mode_ = REC; speed_ = 1; }
    else if (cmd == "still") { mode_ = STILL; speed_ = 0; }
    else if (cmd == "goto") { pos_ = clamp(atof(arg.c_str())); mode_ = STILL; speed_ = 0; }   // frame number
    else if (cmd == "stop") { mode_ = STOP; speed_ = 0; }
    else if (cmd == "ff") { mode_ = FF; speed_ = 10; }
    else if (cmd == "rew") { mode_ = REW; speed_ = -10; }
    else if (cmd == "eject") { mode_ = EJECTED; speed_ = 0; tape_ = false; }
    else if (cmd == "load") { mode_ = STOP; speed_ = 0; tape_ = true; }
    else return false;
    return true;
}

// Questions a switcher and a mixer get alike (the low nibble of `sub` is 1 for a mixer). An editor that finds a device type
// with "learn" (switcher: bit 0x40; mixer: 0x800) sends it the events of SWMEM and MXMEM, and runs SWLRN and MXLRN, which
// read what an operator does on the device's own panel. Nobody does here, so the answers say: nothing to learn.
std::vector<uint8_t> LearnPort::reply(const std::vector<uint8_t>& m) {
    const uint8_t cmd = m[2], sub = m.size() > 3 ? m[3] : 0;
    auto at = [&](size_t i) -> uint8_t { return i < m.size() ? m[i] : 0; };
    if ((cmd == 0x64 || cmd == 0x6C) && (sub & 0xF0) == 0x80) {
        // Status, every 3 fields: 64 80 short form, 6C 80 00 <flags> extended form. Reply (STRAPL FUN_c6023fc4):
        // [02, len, 7C, 80, 00, flags, status word, flags bit0: 4 bytes, bit1: 2 bytes, bit7: number of the effect learned
        // last, FFFF = none]. Status word: 0F00 = busy (0800 reading its own setting, 0400 taking one over), 0 = ready.
        const uint8_t flags = cmd == 0x6C ? at(5) : 0;
        std::vector<uint8_t> r = {0x02, 0, 0x7C, sub, 0x00, flags, busy_polls_ ? busy_ : (uint8_t)0, 0x00};
        if (busy_polls_) busy_polls_--;
        if (flags & 0x01) r.insert(r.end(), {0, 0, 0, 0});
        if (flags & 0x02) r.insert(r.end(), {0, state_});
        if (flags & 0x80) r.insert(r.end(), {0xFF, 0xFF});
        return r;
    }
    // The events for the next preview or edit: 49 10 <part> <up to 60 bytes of the list>
    if (cmd == 0x49 && (sub & 0xFE) == 0x10 && m.size() > 5) {
        if (m[4] == 0) list_.clear();
        list_.insert(list_.end(), m.begin() + 5, m.end());
        return {0x04, 0, 0x59, sub};
    }
    // 2E: read your setting (STOR ED); 2C: take one over. The editor waits to see the device get busy and ready again
    if (cmd == 0x2E) { busy_ = 0x08; busy_polls_ = 6; }
    if (cmd == 0x2C) {
        busy_ = 0x04; busy_polls_ = 6;
        const uint8_t what = sub & 0xFE;
        if (what == 0x00) state_ = READY;                        // 2C 00: go to the start of the events sent with 49 10
        else if (what == 0x10 && m.size() >= 12) start(be32(m, 4), be32(m, 8));   // 2C 10 <in (4)> <out (4)>: run them
        else if (sub != 0x20 && sub != 0x21 && sub != 0x28 && sub != 0x29) state_ = IDLE;    // 2C 1E, 2C 1F: stop
    }
    if (cmd == 0x6E) return {0x02, 0, 0x7E, sub, at(4), 0, 0, 0};                                // a learned effect
    if (cmd == 0x69 && (sub & 0xF0) == 0x10) return {0x02, 0, 0x79, sub, at(4)};                 // its data
    if (cmd == 0x69 && (sub & 0xF0) == 0x20) return {0x02, 0, 0x79, sub, at(4), at(5), at(6), at(7), 0, 0};
    // At start-up: what each of the 8 banks can do (63 40, 63 44) and which banks there are (63 00). The editor repeats
    // the round until all are answered. The events of SWMEM do not depend on these tables.
    if (cmd == 0x63 && sub == 0x40) return {0x02, 0, 0x73, 0x40, at(4), at(5), 0, 0, 0, 0, 0, 0};
    if (cmd == 0x63 && sub == 0x44) return {0x02, 0, 0x73, 0x44, at(4), at(5), at(6), at(7), 0, 0, 0, 0, 0, 0};
    if (cmd == 0x63 && sub == 0x00) return {0x02, 0, 0x73, 0x00, 0x07, 0x11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0};
    return {};
}

// The list: [length (2)] [number of events (2)] [0 (4)], then each event: [length (2)] [1 = transition, 2 = recall] [bank]
// [fields after the in point (4)] [transition: rate in fields (2); recall: register] [payload (4)]
void LearnPort::start(int64_t in, int64_t out) {
    events_.clear(); next_ = 0; out_ = out; state_ = RUNNING;
    if (g_verbose >= 1) {
        std::string h; char b[4]; for (uint8_t x : list_) { snprintf(b, sizeof b, "%02x ", x); h += b; }
        LOGI("IDC: learned events from %lld to %lld: %s\n", (long long)in, (long long)out, h.c_str());
    }
    for (size_t i = 8; i + 2 <= list_.size();) {
        const size_t n = (size_t)(list_[i] << 8 | list_[i + 1]), end = i + 2 + n;
        if (n < 10 || end > list_.size()) break;
        const uint8_t* p = &list_[end - 4];
        const int rate = list_[i + 2] == 1 && n >= 12 ? (list_[i + 8] << 8 | list_[i + 9]) / 2 : 0;
        if (p[0] == 3 && (p[1] == TRANS || p[1] == SOURCE)) events_.push_back({in + (int32_t)be32(list_, i + 4) / 2, rate, p[1], p[2], p[3]});
        else LOGI("IDC: learned event of another device's menus, not run\n");
        i = end;
    }
    std::stable_sort(events_.begin(), events_.end(), [](const Event& a, const Event& b) { return a.frame < b.frame; });
}

std::vector<LearnPort::Event> LearnPort::due(double timeline, bool running) {
    std::vector<Event> now;
    if (state_ != RUNNING || !running) return now;
    while (next_ < events_.size() && (double)events_[next_].frame <= timeline) now.push_back(events_[next_++]);
    if (timeline >= (double)out_) state_ = IDLE;                  // the editor ends the preview when it sees this
    return now;
}

void VirtualSwitcher::take(int to, int type, int frames, const char* why, bool flip) {
    take_++; take_from_ = pgm_; take_to_ = to; take_type_ = type; take_frames_ = type ? frames : 0;
    take_queue_.push_back({event_frame_, type, pgm_, to, take_frames_});
    if (!type || frames <= 0) { if (to != pgm_ && flip) pst_ = pgm_; pgm_ = to; in_trans_ = false; }
    else { in_trans_ = true; trans_to_ = to; pst_ = to; trans_pos_ = 0; trans_len_ = frames; }
    LOGI("IDC %s (switcher): %s %s to %d (%d frames, %s)\n", label.c_str(), why, type == 0 ? "cut" : type == 8 ? "wipe" : "mix",
         to, take_frames_, running_ ? "edit timeline" : "live");
}

void VirtualSwitcher::move(Part p, double to, int frames) {
    Ramp& r = parts_[p];
    const double now = r.now();
    if (r.to == to && (r.frames == 0 || frames > 0)) return;      // there, or on its way
    key_changes_++;
    key_queue_.push_back({event_frame_, p, key_src_, now, to, frames});
    r = {now, to, 0, frames};
    LOGI("IDC %s (switcher): %s to %.0f, fill %d (%d frames)\n", label.c_str(), p == KEY ? "key" : "picture level", to, key_src_, frames);
}

// When a timed event of the switcher or the mixer acts. An edit sends crosspoints one frame ahead of the edit point, a
// preview on it; transitions always carry the point itself. So a crosspoint acts a frame later than it says, but never
// after the transition sent behind it, which takes the bus it sets. The crosspoints of an edit that AUTO REC joins to the
// one before are sent on the point itself; they come after that edit's last event, so after one with a later frame.
template <class Events> static int64_t due(const Events& events, size_t i, uint8_t transition) {
    const int64_t frame = events[i].frame;
    if (events[i].kind == transition) return frame;
    for (size_t k = i + 1; k < events.size(); k++) if (events[k].kind == transition && events[k].frame == frame) return frame;
    for (size_t k = i + 1; k < events.size(); k++) if (events[k].kind == transition && events[k].frame == frame + 1) return frame + 1;
    for (size_t k = 0; k < i; k++) if (events[k].frame > events[i].frame) return frame;
    return frame + 1;
}

// 41 00 / 41 01 .. .. 06 <frame>: AUTO REC ends the pass there, the events from that frame on are off
template <class Events> static void drop_from(Events& events, uint32_t frame) {
    events.erase(std::remove_if(events.begin(), events.end(), [&](const auto& e) { return !e.done && e.frame >= frame; }), events.end());
}

void VirtualSwitcher::advance(double seconds) {
    double frames = seconds * fps_;
    for (auto& r : parts_) if (r.frames && (r.pos += frames) >= r.frames) r.frames = 0;
    if (in_trans_) {
        trans_pos_ += frames;
        if (trans_pos_ >= trans_len_) { in_trans_ = false; pst_ = pgm_; pgm_ = trans_to_; }
    }
    if (!running_) return;
    timeline_ += frames;
    // events due now, in frame order (the list arrives in order; several can share a frame)
    for (size_t i = 0; i < events_.size(); i++) {
        Event& e = events_[i];
        const int64_t at = due(events_, i, 0x50);
        if (e.done || (double)at > timeline_) continue;
        e.done = true;
        event_frame_ = at;
        const auto& d = e.data;
        char b[64]; snprintf(b, sizeof b, "%02x@%u", e.kind, e.frame); last_event_ = b;
        if (e.kind == 0x40 && d.size() >= 5) {
            // crosspoint: [type, key, A, fill, B, ...]: type 0 = cut to A; 4 mix / 8 wipe = A on the program bus,
            // B on the preset bus, taken by the transition event that follows. With a key (fill not FF), bit 0x40 of
            // `key` = what the transition moves is on before it; type bit 0 = that is the whole picture (a fade from or
            // to black, B = black), else the key
            int type = d[0], A = d[2], B = d[4];
            if (d[1] != 0xFF && d[3] != 0xFF) {
                const bool on = d[1] & 0x40, fade = type & 1;
                if (A != 0xFF && A != pgm_) take(A, 0, 0, "event", !panel_);
                if (key_src_ != d[3]) { move(KEY, 0, 0); key_src_ = d[3]; }
                move(KEY, fade || on ? 1 : 0, 0);
                move(LEVEL, fade && !on ? 0 : 1, 0);
                edit_key_ = true;
                continue;
            }
            // A crosspoint without a key ends the edit's own key (CUT OUT). It leaves a key that SWMEM or the panel put on:
            // an edit sends one at its in point, in a preview and for an edit that AUTO REC joins on the point itself, so
            // that it acts a frame after a SWMEM event at the in point
            if (edit_key_) { clear_key(); edit_key_ = false; }
            if (type == 0) { if (A != 0xFF && A != pgm_) take(A, 0, 0, "event", !panel_); }
            else { trans_ = type; if (A != 0xFF && A != pgm_) take(A, 0, 0, "event"); if (B != 0xFF) pst_ = B; }
        } else if (e.kind == 0x50 && d.size() >= 3) {
            // transition: [what, rate (fields, 16 bit)]: 4 = take the preset bus with the pending transition type,
            // 2 = the key on or off, 1 = the picture from or to black
            rate_ = ((d[1] << 8) | d[2]) / 2;
            if (d[0] & 2) move(KEY, parts_[KEY].to ? 0 : 1, rate_);
            if (d[0] & 1) move(LEVEL, parts_[LEVEL].to ? 0 : 1, rate_);
            if (!(d[0] & 3)) take(pst_, trans_ ? trans_ : 4, rate_, "event");
        } else if (e.kind == 0x60 && d.size() >= 2) {
            pattern_ = (d[0] << 8) | d[1];
        } else {
            LOGI("IDC %s (switcher): timed event %02x at %u not modelled\n", label.c_str(), e.kind, e.frame);
        }
    }
    if (!learn_.active()) preset_set_ = false;
    for (const auto& e : learn_.due(timeline_, running_)) { event_frame_ = e.frame; run(e); }
    event_frame_ = -1;
}

// An event of SWMEM (tools/mkdlg.py), all of M/E 1: CUT and MIX take the preset bus, KEY CUT and KEY MIX turn the key on
// or off, FADE BLK fades the picture to or from black; SOURCE sets the preset bus. Without the panel put back for these
// events (no register), the preset bus holds the recorder until SOURCE says otherwise, so that a preview and the edit do
// the same whatever was on it before; in a dissolve or a wipe it is the edit's own. Events stored with the menus' first
// version have a bank of their own for the key (1): CUT and FADE turn it on or off, SOURCE sets its fill.
void VirtualSwitcher::run(const LearnPort::Event& e) {
    enum { CUT, MIX, KEY_CUT, KEY_MIX, FADE_BLACK };
    const bool dissolve = std::any_of(events_.begin(), events_.end(), [](const Event& x) { return x.kind == 0x50; });
    if (!preset_set_ && !dissolve && snapshot_ < 0) pst_ = 1;
    preset_set_ = true;
    if (e.what == LearnPort::SOURCE) {
        if (e.bank == 0) { pst_ = e.value; return; }
        if (key_src_ == e.value) return;
        const double on = parts_[KEY].to;
        move(KEY, 0, 0); key_src_ = e.value; move(KEY, on, 0);
        return;
    }
    const int effect = e.bank == 1 ? KEY_CUT + (e.value ? 1 : 0) : e.value;
    switch (effect) {
    case CUT: take(pst_, 0, 0, "SWMEM"); break;
    case MIX: take(pst_, e.rate ? 4 : 0, e.rate, "SWMEM"); break;
    case KEY_CUT: case KEY_MIX:
        if (!key_src_) key_src_ = 8;                              // AX1
        move(KEY, parts_[KEY].to ? 0 : 1, effect == KEY_MIX ? e.rate : 0);
        edit_key_ = false;
        break;
    case FADE_BLACK: move(LEVEL, parts_[LEVEL].to ? 0 : 1, e.rate); edit_key_ = false; break;
    default: LOGI("IDC %s (switcher): SWMEM effect %d not known\n", label.c_str(), e.value);
    }
}

VirtualSwitcher::Panel VirtualSwitcher::panel() const {
    return {in_trans_ ? trans_to_ : pgm_, in_trans_ ? pgm_ : pst_, trans_, rate_, pattern_, key_src_, parts_[KEY].to, parts_[LEVEL].to, dsk_};
}

void VirtualSwitcher::recall(const Panel& p) {
    if (p.pgm != pgm_ || in_trans_) take(p.pgm, 0, 0, "register");
    pst_ = p.pst; trans_ = p.trans; rate_ = p.rate; pattern_ = p.pattern;
    if (key_src_ != p.key_src) { move(KEY, 0, 0); key_src_ = p.key_src; }
    move(KEY, p.key, 0);
    move(LEVEL, p.level, 0);
    edit_key_ = false;
    dsk_ = p.dsk;
}

std::vector<uint8_t> VirtualSwitcher::device_request(const std::vector<uint8_t>& m) {
    uint8_t cmd = m[2], sub = m.size() > 3 ? m[3] : 0;
    if (!(cmd == 0x64 || cmd == 0x6C || cmd == 0x08)) {
        log_.push_back(m); if (log_.size() > 16) log_.erase(log_.begin());
        if (g_verbose >= 2) {
            std::string h; char b[4]; for (uint8_t x : m) { snprintf(b, sizeof b, "%02x ", x); h += b; }
            LOGI("IDC %s (switcher): <- %s\n", label.c_str(), h.c_str());
        }
    }
    if (cmd == 0x08) {                                   // IDC poll 08 xx (device state)
        if (sub == 0x00) return {0x02, 0, 0x18, 0x00, 0x00, 0x00};
        return {0x02, 0, 0x18, sub, 0x00};
    }
    // SWMEM's event 0, the panel: 2E <0> <banks (2)> <register (2)> stores it at the first STOR ED of an edit's events,
    // 2C 00 <0 (2)> <banks (2)> <register (2)> puts it back before they run. There is one bank, M/E 1, with its key
    if (cmd == 0x2E && m.size() >= 8 && (m[4] | m[5])) {
        const int reg = m[6] << 8 | m[7];
        const Panel p = panel();
        auto it = std::find_if(registers_.begin(), registers_.end(), [&](const auto& r) { return r.first == reg; });
        if (it != registers_.end()) it->second = p; else registers_.push_back({reg, p});
        stored_ = reg;
        LOGI("IDC %s (switcher): panel stored in register %d: pgm %d pst %d, key %s (fill %d), picture %s, DSK %s\n", label.c_str(), reg,
             p.pgm, p.pst, p.key ? "on" : "off", p.key_src, p.level ? "up" : "black", p.dsk ? "on" : "off");
    }
    if (cmd == 0x2C && sub == 0x00 && m.size() >= 10) {
        const int reg = m[8] << 8 | m[9];
        auto it = std::find_if(registers_.begin(), registers_.end(), [&](const auto& r) { return r.first == reg; });
        panel_ = it != registers_.end() && (m[6] | m[7]);
        snapshot_ = panel_ ? reg : -1;
        if (panel_) { recall(it->second); LOGI("IDC %s (switcher): panel of register %d put back\n", label.c_str(), reg); }
    }
    if (auto r = learn_.reply(m); !r.empty()) return r;
    if (cmd == 0x21 && sub == 0x40 && m.size() >= 9) {
        // live crosspoint on the program bus (MONITOR SELECT = PGM: source keys, end of a preview): 21 40 00 02 00 ff xx
        int x = m[8];
        if (x != 0xFF) { clear_key(); edit_key_ = panel_ = false; }
        if (x != 0xFF && x != pgm_) take(x, 0, 0, "source key");
        return {0x04, 0, 0x31, sub};
    }
    if (cmd == 0x41) {
        // timed events on the edit timeline: 41 kk fl 02 <frame (4)> <data>; 41 00 = clear the list
        if (sub == 0x00 && m.size() >= 11 && m[6] == 0x06) drop_from(events_, be32(m, 7));
        else if (sub == 0x00) { events_.clear(); running_ = false; }
        else if (m.size() >= 10) {
            Event e; e.frame = be32(m, 6); e.kind = sub; e.data.assign(m.begin() + 10, m.end());
            events_.push_back(e);
        }
        return {0x04, 0, 0x51, sub};
    }
    if (cmd == 0x40 && sub == 0x00 && m.size() >= 8) {   // start the edit timeline (same value as the VTRs get)
        timeline_ = (double)be32(m, 4); running_ = true;
        if (!learn_.ready() && !learn_.active()) panel_ = false;     // no SWMEM events in this one
        LOGI("IDC %s (switcher): timeline started at %u, %zu events\n", label.c_str(), be32(m, 4), events_.size());
        return {0x04, 0, 0x50, sub};
    }
    if (cmd == 0x24 && sub == 0x18) running_ = false;   // 24 10 at the roll, 24 18 at the end of the sequence
    if (g_verbose >= 1 && !(cmd == 0x24 || cmd == 0x42 || cmd == 0x4F)) {
        std::string h; char b[4]; for (uint8_t x : m) { snprintf(b, sizeof b, "%02x ", x); h += b; }
        LOGI("IDC %s (switcher): acked %s\n", label.c_str(), h.c_str());
    }
    return {0x04, 0, (uint8_t)(cmd + 0x10), sub};
}

std::string VirtualSwitcher::status_json() const {
    std::string last;
    for (auto& m : log_) {
        last += last.empty() ? "\"" : ",\"";
        char b[4]; for (uint8_t x : m) { snprintf(b, sizeof b, "%02x", x); last += b; }
        last += "\"";
    }
    int pending = 0; for (auto& e : events_) if (!e.done) pending++;
    const char* tn = trans_ == 8 ? "wipe" : trans_ == 4 ? "mix" : "cut";
    const char* tk = take_type_ == 8 ? "wipe" : take_type_ ? "mix" : "cut";
    char buf[1024];
    const Ramp &k = parts_[KEY], &l = parts_[LEVEL];
    snprintf(buf, sizeof buf,
             "{\"kind\":\"switcher\",\"label\":\"%s\",\"pgm\":%d,\"pst\":%d,\"transition\":\"%s\",\"rate\":%d,\"pattern\":%d,"
             "\"in_transition\":%s,\"progress\":%.3f,\"take\":{\"n\":%llu,\"type\":\"%s\",\"from\":%d,\"to\":%d,\"frames\":%d},"
             "\"timeline\":{\"running\":%s,\"frame\":%.0f,\"pending\":%d,\"last\":\"%s\"},\"snapshot\":%d,\"stored\":%d,\"dsk\":%s,"
             "\"keyer\":{\"changes\":%llu,\"src\":%d,\"key\":{\"now\":%.3f,\"to\":%.0f,\"frames\":%d},\"level\":{\"now\":%.3f,\"to\":%.0f,\"frames\":%d}},\"recent\":[",
             label.c_str(), pgm_, pst_, tn, rate_, pattern_, in_trans_ ? "true" : "false", in_trans_ && trans_len_ > 0 ? trans_pos_ / trans_len_ : 0.0,
             (unsigned long long)take_, tk, take_from_, take_to_, take_frames_, running_ ? "true" : "false", timeline_, pending,
             last_event_.c_str(), snapshot_, stored_, dsk_ ? "true" : "false", (unsigned long long)key_changes_, key_src_, k.now(), k.to, k.frames, l.now(), l.to, l.frames);
    return std::string(buf) + last + "]}";
}

// From outside the editor (HTTP POST /devices/<port>): pgm N (cut), pst N, cut (take the preset bus),
// auto [frames] (transition to the preset bus), trans cut|mix|wipe, rate N (frames), key 1|0 (M/E 1's key on or off),
// dsk 1|0 (the downstream key, which the desktop app keys)
bool VirtualSwitcher::control(const std::string& cmd, const std::string& arg) {
    if (cmd == "pgm") take(atoi(arg.c_str()), 0, 0, "remote");
    else if (cmd == "pst") pst_ = atoi(arg.c_str());
    else if (cmd == "cut") take(pst_, 0, 0, "remote");
    else if (cmd == "auto") take(pst_, trans_ ? trans_ : 4, arg.empty() ? rate_ : atoi(arg.c_str()), "remote");
    else if (cmd == "trans") trans_ = arg == "wipe" ? 8 : arg == "mix" ? 4 : 0;
    else if (cmd == "rate") rate_ = std::max(1, atoi(arg.c_str()));
    else if (cmd == "key") { if (!key_src_) key_src_ = 8; move(KEY, atoi(arg.c_str()) ? 1 : 0, 0); edit_key_ = false; }   // M/E 1's key (AX1) on or off
    else if (cmd == "dsk") dsk_ = atoi(arg.c_str()) != 0;
    else return false;
    return true;
}

void VirtualMixer::set_bus(Bus& b, const uint8_t* d, size_t n) {
    for (size_t i = 0; i < CHANNELS && i < n; i++) if (d[i] != 0xFE && d[i] != 0xE0) b.src[i] = d[i] == 0xFF ? 0 : d[i];   // FE, E0 = leave, FF = no source
    if (n >= CHANNELS + 2) b.route = (uint16_t)((d[4] << 8) | d[5]);
}

void VirtualMixer::take(const Bus& to, int frames, int64_t event) {
    if (to == (in_trans_ ? trans_to_ : pgm_)) return;
    if (in_trans_ && frames > 0) { pgm_ = trans_to_; in_trans_ = false; }   // cut short: finish the crossfade first
    if (to == pgm_ && !in_trans_) return;
    take_++;
    take_queue_.push_back({event, pgm_, to, frames});
    LOGI("IDC %s (mixer): %s to %d %d %d %d route %04x (%d frames, %s)\n", label.c_str(), frames ? "crossfade" : "cut",
         to.src[0], to.src[1], to.src[2], to.src[3], to.route, frames, event >= 0 ? "edit timeline" : "live");
    if (frames > 0) { in_trans_ = true; trans_to_ = to; trans_pos_ = 0; trans_len_ = frames; }
    else if (in_trans_) {
        // a cut on some channels while others crossfade (an edit on A1 and A2 sends A3 and A4 back to the recorder at
        // the in point): only the channels that change cut, the others go on with the crossfade
        for (int i = 0; i < CHANNELS; i++) {
            const uint16_t nibble = (uint16_t)(0xF000 >> (4 * i));
            if (to.src[i] == trans_to_.src[i] && !((to.route ^ trans_to_.route) & nibble)) continue;
            pgm_.src[i] = to.src[i];
            pgm_.route = (uint16_t)((pgm_.route & ~nibble) | (to.route & nibble));
        }
        trans_to_ = to;
        if (pgm_ == trans_to_) in_trans_ = false;
    } else pgm_ = to;
}

void VirtualMixer::advance(double seconds) {
    const double frames = seconds * fps_;
    if (in_trans_ && (trans_pos_ += frames) >= trans_len_) { in_trans_ = false; if (!preset_set_) pst_ = pgm_; pgm_ = trans_to_; }
    if (!running_) return;
    timeline_ += frames;
    for (size_t i = 0; i < events_.size(); i++) {
        Event& e = events_[i];
        const int64_t at = due(events_, i, 0x51);
        if (e.done || (double)at > timeline_) continue;
        e.done = true;
        const auto& d = e.data;
        if (e.kind == 0x41) { Bus b = in_trans_ ? trans_to_ : pgm_; set_bus(b, d.data(), d.size()); take(b, 0, at); }
        else if (e.kind == 0x43) set_bus(pst_, d.data(), d.size());
        else if (e.kind == 0x51 && d.size() >= 3) take(pst_, ((d[1] << 8) | d[2]) / 2, at);
        else if (e.kind != 0x49) LOGI("IDC %s (mixer): timed event %02x at %u not modelled\n", label.c_str(), e.kind, e.frame);
    }
    if (!learn_.active()) preset_set_ = false;
    if (const auto now = learn_.due(timeline_, running_); !now.empty()) run(now);
}

// Events of MXMEM: CH-1 to CH-4 (a mask) go to the preset bus and leave there what they had; SOURCE puts one source on the
// preset bus for all four. It holds the recorder until then, as on the switcher. Channels that start together at one rate
// are one crossfade.
void VirtualMixer::run(const std::vector<LearnPort::Event>& events) {
    const bool dissolve = std::any_of(events_.begin(), events_.end(), [](const Event& x) { return x.kind == 0x51; });
    if (!preset_set_ && !dissolve) { pst_.src.fill(1); pst_.route = 0x8421; }
    preset_set_ = true;
    for (size_t i = 0; i < events.size(); i++) {
        const auto& e = events[i];
        if (e.what == LearnPort::SOURCE) { pst_.src.fill(e.value); pst_.route = 0x8421; continue; }
        int mask = e.value;
        while (i + 1 < events.size() && events[i + 1].what == e.what && events[i + 1].frame == e.frame && events[i + 1].rate == e.rate)
            mask |= events[++i].value;
        Bus to = in_trans_ ? trans_to_ : pgm_;
        for (int ch = 0; ch < CHANNELS; ch++) {
            if (!(mask >> ch & 1)) continue;
            const uint16_t nibble = (uint16_t)(0xF000 >> (4 * ch)), route = to.route;
            std::swap(to.src[ch], pst_.src[ch]);
            to.route = (uint16_t)((route & ~nibble) | (pst_.route & nibble));
            pst_.route = (uint16_t)((pst_.route & ~nibble) | (route & nibble));
        }
        take(to, e.rate, e.frame);
    }
}

std::vector<uint8_t> VirtualMixer::device_request(const std::vector<uint8_t>& m) {
    const uint8_t cmd = m[2], sub = m.size() > 3 ? m[3] : 0;
    if (g_verbose >= 2 && cmd != 0x08) {
        std::string h; char b[4]; for (uint8_t x : m) { snprintf(b, sizeof b, "%02x ", x); h += b; }
        LOGI("IDC %s (mixer): %s\n", label.c_str(), h.c_str());
    }
    if (cmd == 0x08) {                                   // IDC poll 08 xx (device state), as on the switcher
        if (sub == 0x00) return {0x02, 0, 0x18, 0x00, 0x00, 0x00};
        return {0x02, 0, 0x18, sub, 0x00};
    }
    if (auto r = learn_.reply(m); !r.empty()) return r;
    if (cmd == 0x21 && sub == 0x41 && m.size() >= 10) {  // live crosspoints: 21 41 fl 01 <A1-A4> [routing word]
        Bus b = in_trans_ ? trans_to_ : pgm_;
        set_bus(b, m.data() + 6, m.size() - 6);
        take(b, 0, -1);
    } else if (cmd == 0x41) {                            // timed events: 41 kk fl 02 <frame (4)> <data>; 41 01 00 03 07 = clear
        if (sub == 0x01 && m.size() >= 11 && m[6] == 0x06) drop_from(events_, be32(m, 7));
        else if (sub == 0x00 || sub == 0x01) { events_.clear(); running_ = false; }
        else if (m.size() >= 10) events_.push_back({be32(m, 6), sub, std::vector<uint8_t>(m.begin() + 10, m.end())});
    } else if (cmd == 0x40 && sub == 0x00 && m.size() >= 8) { timeline_ = (double)be32(m, 4); running_ = true; }
    else if (cmd == 0x24 && sub == 0x18) running_ = false;
    return {0x04, 0, (uint8_t)(cmd + 0x10), sub};
}

std::string VirtualMixer::json(const Bus& b) {
    char s[80];
    snprintf(s, sizeof s, "\"src\":[%d,%d,%d,%d],\"route\":\"%04x\"", b.src[0], b.src[1], b.src[2], b.src[3], b.route);
    return s;
}

std::string VirtualMixer::json(const Levels& l) const {
    char s[256];
    snprintf(s, sizeof s, "\"fader\":[%.1f,%.1f,%.1f,%.1f],\"mute\":[%s,%s,%s,%s],\"patch\":{",
             l.fader[0], l.fader[1], l.fader[2], l.fader[3],
             l.mute[0] ? "true" : "false", l.mute[1] ? "true" : "false", l.mute[2] ? "true" : "false", l.mute[3] ? "true" : "false");
    std::string j = s;
    for (size_t i = 0; i < decks_.size(); i++) {
        snprintf(s, sizeof s, "%s\"%c\":\"%04x\"", i ? "," : "", decks_[i], l.patch[decks_[i] - 'A']);
        j += s;
    }
    return j + "}";
}

std::string VirtualMixer::status_json() const {
    char s[96];
    snprintf(s, sizeof s, ",\"in_transition\":%s,\"progress\":%.3f,", in_trans_ ? "true" : "false", in_trans_ ? trans_pos_ / trans_len_ : 0.0);
    return "{\"kind\":\"mixer\",\"label\":\"" + label + "\",\"pgm\":{" + json(pgm_) + "},\"to\":{" + json(in_trans_ ? trans_to_ : pgm_) + "}" + s +
           json(levels_) + "}";
}

// From outside (HTTP POST /devices/<port>); channel = 1-4: fader <channel> <dB>,
// mute <channel> <0|1>, patch <deck port> <routing word, hex>, xpt <crosspoint> (all channels, live)
bool VirtualMixer::control(const std::string& cmd, const std::string& arg) {
    const size_t space = arg.find(' ');
    const std::string value = space == std::string::npos ? "" : arg.substr(space + 1);
    if (cmd == "xpt") { Bus b; b.src.fill(atoi(arg.c_str())); take(b, 0, -1); return true; }
    if (value.empty()) return false;
    if (cmd == "patch") {
        const int port = arg[0] - 'A';
        if (port < 0 || port >= PORTS) return false;
        levels_.patch[port] = (uint16_t)strtoul(value.c_str(), nullptr, 16);
        return true;
    }
    const int ch = atoi(arg.c_str()) - 1;
    if (ch < 0 || ch >= CHANNELS) return false;
    const double v = atof(value.c_str());
    if (cmd == "fader") levels_.fader[ch] = std::min(12.0, std::max(-90.0, v));   // -90 = off
    else if (cmd == "mute") levels_.mute[ch] = v != 0;
    else return false;
    return true;
}
