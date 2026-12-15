#include "edit_log.h"
#include <cmath>
#include <cstdio>

static const double FRAMES_PER_CYCLE = 30000.0 / 1001.0 / CPU_HZ;
static const size_t MAX_MOVES = 5000;      // per recording (each jog step is one)
static const size_t MAX_LEVELS = 20000;    // per recording (each fader step is one)
static const size_t RECENT_TAKES = 64;

void EditLog::add(char port, SerialPeer* peer) {
    if (auto* v = dynamic_cast<VirtualVtr*>(peer)) decks_.push_back({port, v});
    else if (auto* s = dynamic_cast<VirtualSwitcher*>(peer)) { if (!sw_) sw_ = s; }
    else if (auto* m = dynamic_cast<VirtualMixer*>(peer)) { if (!mixer_) mixer_ = m; }
}

void EditLog::poll(uint64_t cycles) {
    const double t = (double)cycles * FRAMES_PER_CYCLE;
    if (sw_ && sw_->takes() != seen_take_) {
        for (const auto& k : sw_->take_queue()) {
            Take take{t, k.event, k.type == 0 ? "cut" : k.type == 8 ? "wipe" : "mix", k.from, k.to, k.frames};
            recent_.push_back(take);
            for (auto& d : decks_) if (d.open >= 0) place(recs_[d.open], take);
        }
        sw_->take_queue().clear();
        seen_take_ = sw_->takes();
        if (recent_.size() > RECENT_TAKES) recent_.erase(recent_.begin(), recent_.end() - RECENT_TAKES);
    }
    if (sw_ && sw_->key_changes() != seen_key_) {
        for (const auto& k : sw_->key_queue()) {
            recent_key_.push_back({t, k});
            for (auto& d : decks_) if (d.open >= 0) place(recs_[d.open], recent_key_.back());
        }
        sw_->key_queue().clear();
        seen_key_ = sw_->key_changes();
        if (recent_key_.size() > RECENT_TAKES) recent_key_.erase(recent_key_.begin(), recent_key_.end() - RECENT_TAKES);
    }
    if (mixer_ && mixer_->takes() != seen_audio_) {
        for (const auto& k : mixer_->take_queue()) {
            recent_audio_.push_back({t, k});
            for (auto& d : decks_) if (d.open >= 0) place(recs_[d.open], recent_audio_.back());
        }
        mixer_->take_queue().clear();
        seen_audio_ = mixer_->takes();
        if (recent_audio_.size() > RECENT_TAKES) recent_audio_.erase(recent_audio_.begin(), recent_audio_.end() - RECENT_TAKES);
    }
    for (auto& d : decks_) {
        if (d.vtr->recordings() != d.rec_n) { d.rec_n = d.vtr->recordings(); open(d, t); }
        if (d.open < 0) continue;
        Recording& r = recs_[d.open];
        follow(r, t);
        r.tracks = d.vtr->track_changes();
        if (mixer_ && r.levels.size() < MAX_LEVELS && !(r.levels.back().levels == mixer_->levels())) {
            const int64_t at = std::llround((double)r.in + t - r.t_in);
            if (r.levels.back().at == at) r.levels.back().levels = mixer_->levels();
            else r.levels.push_back({at, mixer_->levels()});
        }
        if (d.vtr->rec_to() >= 0) { r.out = std::llround(d.vtr->rec_to()); d.open = -1; }
        else if (d.vtr->mode() != VirtualVtr::REC) { r.out = std::llround((double)r.in + t - r.t_in); d.open = -1; }
    }
}

void EditLog::open(Deck& d, double t) {
    Recording r;
    r.id = (int)recs_.size() + 1; r.port = d.port;
    r.in = std::llround(d.vtr->rec_from());
    r.t_in = t - (d.vtr->position() - (double)r.in);
    r.tracks = d.vtr->track_changes(); r.manual = d.vtr->rec_manual();
    r.pgm = sw_ ? sw_->program() : 0;
    // the takes at the in point may have run a moment before the recorder went into record
    bool earlier = false;
    for (const auto& k : recent_) if (k.t >= r.t_in - k.frames - 2) { if (!earlier) r.pgm = k.from; earlier = true; place(r, k); }
    if (sw_) {
        r.key_src = sw_->key_source();
        bool seen[2] = {false, false};
        for (auto p : {VirtualSwitcher::KEY, VirtualSwitcher::LEVEL}) r.parts[p] = sw_->part(p);
        for (const auto& k : recent_key_) {
            if (k.t < r.t_in - k.move.frames - 2) continue;
            if (!seen[k.move.part]) r.parts[k.move.part] = k.move.from;
            seen[k.move.part] = true;
            place(r, k);
        }
    }
    if (mixer_) {
        r.audio = mixer_->program();
        r.levels.push_back({r.in, mixer_->levels()});
        earlier = false;
        for (const auto& k : recent_audio_) if (k.t >= r.t_in - k.take.frames - 2) { if (!earlier) r.audio = k.take.from; earlier = true; place(r, k); }
    }
    recs_.push_back(r);
    d.open = (int)recs_.size() - 1;
}

void EditLog::place(Recording& r, const Take& k) {
    int64_t at = k.event >= 0 ? k.event : std::llround((double)r.in + k.t - r.t_in);
    if (at + k.frames <= r.in) { r.pgm = k.to; return; }             // done by the in point
    r.takes.push_back({at, k});
}

void EditLog::place(Recording& r, const KeyMove& k) {
    const int64_t at = k.move.event >= 0 ? k.move.event : std::llround((double)r.in + k.t - r.t_in);
    if (at + k.move.frames <= r.in && r.key_moves.empty()) { r.parts[k.move.part] = k.move.to; r.key_src = k.move.src; return; }
    if (r.key_moves.empty() && r.parts[VirtualSwitcher::KEY] == 0) r.key_src = k.move.src;   // set with the first move; not seen before
    r.key_moves.push_back({at, k.move});
}

void EditLog::place(Recording& r, const AudioTake& k) {
    const int64_t at = k.take.event >= 0 ? k.take.event : std::llround((double)r.in + k.t - r.t_in);
    if (at + k.take.frames <= r.in && r.audio_takes.empty()) { r.audio = k.take.to; return; }   // done by the in point
    r.audio_takes.push_back({at, k.take});
}

// A deck's line is continued as long as it moves at the same speed; anything else (stop, cue, jog step) starts a new one
void EditLog::follow(Recording& r, double t) {
    const double now = (double)r.in + t - r.t_in;
    for (auto& d : decks_) {
        if (d.port == r.port) continue;
        const Move* last = nullptr;
        for (auto m = r.moves.rbegin(); m != r.moves.rend(); ++m) if (m->port == d.port) { last = &*m; break; }
        const double pos = d.vtr->position(), speed = d.vtr->speed();
        if (last && last->speed == speed && std::fabs(last->frame + (now - (double)last->at) * speed - pos) < 0.5) continue;
        if (r.moves.size() >= MAX_MOVES) continue;
        const int64_t at = last ? std::llround(now) : r.in;
        double frame;
        if (d.vtr->in_edit() && speed == 1) frame = (double)(at + d.vtr->edit_offset());   // exact: from the edit's in points
        else frame = std::round((pos + ((double)at - now) * speed) * 100) / 100;
        r.moves.push_back({d.port, at, frame, speed, d.vtr->in_edit()});
    }
}

std::string EditLog::json() const {
    std::string j = "{\"session\":\"" + session_ + "\",\"recordings\":[";
    char b[256];
    for (size_t i = 0; i < recs_.size(); i++) {
        const Recording& r = recs_[i];
        snprintf(b, sizeof b, "%s{\"id\":%d,\"port\":\"%c\",\"in\":%lld,\"out\":%s,\"tracks\":%d,\"manual\":%s,\"pgm\":%d,\"takes\":[",
                 i ? "," : "", r.id, r.port, (long long)r.in, r.out < 0 ? "null" : std::to_string(r.out).c_str(), r.tracks.front().tracks,
                 r.manual ? "true" : "false", r.pgm);
        j += b;
        bool first = true;
        for (const auto& k : r.takes) {
            if (r.out >= 0 && k.at >= r.out) continue;
            snprintf(b, sizeof b, "%s{\"at\":%lld,\"type\":\"%s\",\"from\":%d,\"to\":%d,\"frames\":%d}", first ? "" : ",",
                     (long long)k.at, k.take.type.c_str(), k.take.from, k.take.to, k.take.frames);
            j += b; first = false;
        }
        j += "]";
        // only when there is a key or a fade
        bool used = r.parts[VirtualSwitcher::KEY] > 0 || r.parts[VirtualSwitcher::LEVEL] < 1;
        for (const auto& k : r.key_moves) if (r.out < 0 || k.at < r.out) used = true;
        if (used) {
            snprintf(b, sizeof b, ",\"keyer\":{\"src\":%d,\"key\":%.3f,\"level\":%.3f,\"moves\":[", r.key_src, r.parts[VirtualSwitcher::KEY], r.parts[VirtualSwitcher::LEVEL]);
            j += b; first = true;
            for (const auto& k : r.key_moves) {
                if (r.out >= 0 && k.at >= r.out) continue;
                snprintf(b, sizeof b, "%s{\"at\":%lld,\"what\":\"%s\",\"src\":%d,\"from\":%.3f,\"to\":%.3f,\"frames\":%d}", first ? "" : ",", (long long)k.at,
                         k.move.part == VirtualSwitcher::KEY ? "key" : "level", k.move.src, k.move.from, k.move.to, k.move.frames);
                j += b; first = false;
            }
            j += "]}";
        }
        if (mixer_) {
            j += ",\"audio\":{" + VirtualMixer::json(r.audio) + ",\"takes\":[";
            first = true;
            for (const auto& k : r.audio_takes) {
                if (r.out >= 0 && k.at >= r.out) continue;
                snprintf(b, sizeof b, "%s{\"at\":%lld,\"frames\":%d,", first ? "" : ",", (long long)k.at, k.take.frames);
                j += b + VirtualMixer::json(k.take.to) + "}"; first = false;
            }
            j += "],\"levels\":[";
            first = true;
            for (const auto& l : r.levels) {
                if (r.out >= 0 && l.at >= r.out) continue;
                snprintf(b, sizeof b, "%s{\"at\":%lld,", first ? "" : ",", (long long)l.at);
                j += b + mixer_->json(l.levels) + "}"; first = false;
            }
            j += "]}";
        }
        j += ",\"track_changes\":[";
        first = true;
        for (size_t n = 1; n < r.tracks.size(); n++) {
            if (r.out >= 0 && r.tracks[n].at >= r.out) continue;
            snprintf(b, sizeof b, "%s{\"at\":%lld,\"tracks\":%d}", first ? "" : ",", (long long)r.tracks[n].at, r.tracks[n].tracks);
            j += b; first = false;
        }
        j += "],\"decks\":[";
        first = true;
        for (const auto& m : r.moves) {
            if (r.out >= 0 && m.at >= r.out) continue;
            snprintf(b, sizeof b, "%s{\"port\":\"%c\",\"at\":%lld,\"frame\":%.2f,\"speed\":%.3f,\"edit\":%s}", first ? "" : ",", m.port, (long long)m.at, m.frame, m.speed, m.edit ? "true" : "false");
            j += b; first = false;
        }
        j += "]}";
    }
    return j + "]}";
}
