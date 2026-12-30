// The official YouTube player behind the small part of the <audio> interface that player.js uses.
// The video stays on screen while it plays: YouTube doesn't allow a hidden player, taking the sound apart,
// or anything drawn over the picture. That is also why the equalizer and the analysis can't hear it.
import { learnVideo } from './youtube.js';

const ERRORS = {
  2: '동영상 주소가 올바르지 않습니다', 5: '이 브라우저에서 재생할 수 없는 동영상입니다', 100: '삭제되었거나 비공개인 동영상입니다',
  101: '올린 사람이 다른 앱에서의 재생을 막아 둔 동영상입니다', 150: '올린 사람이 다른 앱에서의 재생을 막아 둔 동영상입니다', 153: 'YouTube가 이 앱을 확인하지 못했습니다',
};

let api = null;
function loadApi() {
  return api ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    const fail = () => { api = null; s.remove(); reject(new Error('YouTube에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요')); };
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = fail;
    document.head.append(s);
  });
}

class YouTubeMedia extends EventTarget {
  #video = ''; #loaded = ''; #ready = false; #wanted = false; #held = false; #start = 0; #asked = 0; #volume = 1; #p = null; #made = null; #timer = 0;
  message = ''; // why the last 'error' or 'blocked' event happened

  get src() { return this.#video; }
  set src(id) { this.#video = id; this.#loaded = ''; this.#ready = false; this.#start = 0; }
  get readyState() { return this.#ready ? 1 : 0; }
  get paused() { return !this.#wanted; }
  get duration() { return (this.#ready && this.#p.getDuration()) || NaN; }
  get currentTime() { return this.#ready ? this.#p.getCurrentTime() : this.#start; }
  set currentTime(s) { if (this.#ready) this.#p.seekTo(s, true); else this.#start = s; }
  set volume(v) { this.#volume = v; this.#p?.setVolume(Math.round(v * 100)); }
  load() {}

  async play() {
    const id = this.#video;
    this.#wanted = true;
    this.#held = false;
    await this.#make();
    if (id !== this.#video || !this.#wanted) return; // another video was picked, or paused, meanwhile
    if (this.#loaded === id) this.#p.playVideo();
    else { this.#loaded = id; this.#asked = this.#start; this.#p.loadVideoById({ videoId: id, startSeconds: this.#start }); }
  }
  pause() {
    this.#held = this.#wanted && !this.#ready; // paused before the video began: it may still start by itself
    this.#wanted = false;
    this.#stopClock();
    if (this.#loaded) this.#p.pauseVideo();
  }

  #emit(type) { this.dispatchEvent(new Event(type)); }
  #stopClock() { clearInterval(this.#timer); this.#timer = 0; }
  #make() {
    return this.#made ||= loadApi().then((YT) => new Promise((resolve) => {
      const p = new YT.Player('ytPlayer', {
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, rel: 0, controls: 0, iv_load_policy: 3, origin: location.origin },
        events: {
          onReady: () => { this.#p = p; this.volume = this.#volume; resolve(); },
          onStateChange: (e) => this.#state(e.data),
          onError: (e) => this.#fail('error', ERRORS[e.data] || `YouTube 재생 오류 (${e.data})`),
          onAutoplayBlocked: () => this.#fail('blocked', '브라우저가 자동 재생을 막았습니다. 재생 버튼을 한 번 더 눌러 주세요'),
        },
      });
    })).catch((e) => { this.#made = null; this.#wanted = false; throw e; });
  }
  #fail(type, message) {
    this.#stopClock();
    this.#wanted = false;
    if (type === 'error') this.#loaded = '';
    this.message = message;
    this.#emit(type);
  }
  #state(s) {
    if (!this.#loaded) return; // still about the video before this one
    if ((s === 1 || s === 3) && !this.#ready) {
      this.#ready = true;
      if (this.#start !== this.#asked) this.#p.seekTo(this.#start, true); // the user moved while it was loading
      this.#emit('loadedmetadata');
    }
    if (!this.#ready) return;
    if (s === 1 && this.#held) { this.#held = false; this.#p.pauseVideo(); }
    else if (s === 1) {
      this.#wanted = true;
      if (!this.#timer) this.#timer = setInterval(() => this.#emit('timeupdate'), 250);
      const d = this.#p.getVideoData?.();
      if (d?.video_id === this.#loaded) learnVideo(d.video_id, { title: d.title, author: d.author, duration: this.duration || 0 });
      this.#emit('play');
    } else if (s === 2 || s === 0) {
      this.#wanted = false;
      this.#stopClock();
      this.#emit('timeupdate');
      this.#emit('pause');
      if (s === 0) this.#emit('ended');
    }
  }
}
export const ytMedia = new YouTubeMedia();
