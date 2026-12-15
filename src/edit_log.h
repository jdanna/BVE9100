#pragma once
#include "devices/idc_peers.h"
#include <cstdint>
#include <string>
#include <vector>

// As-run log of what the virtual recorders record (GET /edits), exact to the frame, so that a client can build the
// record tape from the decks' media: for each recording, what the switcher and the audio mixer had on program, the
// mixer's faders, mutes and patches, and where every other deck was. Everything is placed in tape frames of the recorder. Edits run by the editor are placed by their own in points
// and event times rather than by when the devices happened to act on them.
class EditLog {
public:
    explicit EditLog(std::string session) : session_(std::move(session)) {}
    void add(char port, SerialPeer* peer);
    void poll(uint64_t cycles);            // after the devices have advanced
    std::string json() const;
private:
    struct Take { double t; int64_t event; std::string type; int from, to, frames; };   // event: edit timeline frame, -1 = live
    struct Placed { int64_t at; Take take; };
    struct KeyMove { double t; VirtualSwitcher::KeyRecord move; };
    struct PlacedKey { int64_t at; VirtualSwitcher::KeyRecord move; };
    struct AudioTake { double t; VirtualMixer::TakeRecord take; };
    struct PlacedAudio { int64_t at; VirtualMixer::TakeRecord take; };
    struct PlacedLevels { int64_t at; VirtualMixer::Levels levels; };
    struct Move { char port; int64_t at; double frame, speed; bool edit; };   // deck `port` is at `frame` when the tape is
    // at `at`; edit: the editor rolls it for this edit (the sound of an audio-only edit comes from these decks)
    struct Recording {
        int id; char port; int64_t in, out = -1; double t_in;        // t_in: time of the in point, in frames
        std::vector<VirtualVtr::TrackChange> tracks; bool manual; int pgm;    // tracks: first = at the in point
        std::vector<Placed> takes; std::vector<Move> moves;
        int key_src = 0; double parts[2] = {0, 1}; std::vector<PlacedKey> key_moves;   // the switcher's key and fade, at the in point and after
        VirtualMixer::Bus audio; std::vector<PlacedAudio> audio_takes; std::vector<PlacedLevels> levels;
    };
    struct Deck { char port; VirtualVtr* vtr; uint64_t rec_n = 0; int open = -1; };  // open: index in recs_
    void open(Deck& d, double t);
    void place(Recording& r, const Take& k);
    void place(Recording& r, const AudioTake& k);
    void place(Recording& r, const KeyMove& k);
    void follow(Recording& r, double t);
    std::string session_;
    std::vector<Deck> decks_;
    VirtualSwitcher* sw_ = nullptr;
    VirtualMixer* mixer_ = nullptr;
    uint64_t seen_take_ = 0, seen_audio_ = 0, seen_key_ = 0;
    std::vector<KeyMove> recent_key_;
    std::vector<AudioTake> recent_audio_;
    std::vector<Take> recent_;                                        // takes a recording about to start may need
    std::vector<Recording> recs_;
};
