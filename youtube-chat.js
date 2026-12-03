// Minimal YouTube live chat reader (reads the public chat like the popout chat page does).
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function videoIdFrom(input) {
  input = String(input || '').trim();
  if (/^[\w-]{11}$/.test(input)) return input;
  const m = input.match(/(?:live\/|v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/);
  return m ? m[1] : null;
}

function textOf(runs) {
  return (runs || []).map((r) => r.text ?? (r.emoji ? (r.emoji.shortcuts?.[0] || '') : '')).join('');
}

class YouTubeChat {
  constructor({ videoId, onMessage, onStatus }) {
    this.videoId = videoId;
    this.onMessage = onMessage;
    this.onStatus = onStatus || (() => {});
    this.stopped = false;
    this.seen = new Set();
  }

  async init() {
    const res = await fetch(`https://www.youtube.com/live_chat?is_popout=1&v=${this.videoId}`, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
    });
    const html = await res.text();
    this.apiKey = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1];
    this.clientVersion = html.match(/"clientVersion":"([^"]+)"/)?.[1] || '2.20261202.00.00';
    this.continuation = html.match(/"continuation":"([^"]+)"/)?.[1];
    if (!this.apiKey || !this.continuation) throw new Error('Live chat not found (is the stream live?)');
    this.firstPoll = true; // skip the backlog that's already in chat
  }

  async poll() {
    const res = await fetch(`https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=${this.apiKey}&prettyPrint=false`, {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        context: { client: { clientName: 'WEB', clientVersion: this.clientVersion, hl: 'en' } },
        continuation: this.continuation,
      }),
    });
    if (!res.ok) throw new Error('Chat request failed: ' + res.status);
    const data = await res.json();
    const lcc = data.continuationContents?.liveChatContinuation;
    if (!lcc) throw new Error('Chat ended or unavailable');
    const cont = lcc.continuations?.[0] || {};
    const c = cont.invalidationContinuationData || cont.timedContinuationData || cont.reloadContinuationData;
    if (c?.continuation) this.continuation = c.continuation;
    const wait = Math.min(Math.max(c?.timeoutMs || 3000, 1500), 4000);

    for (const a of lcc.actions || []) {
      const item = a.addChatItemAction?.item;
      const r = item?.liveChatTextMessageRenderer || item?.liveChatPaidMessageRenderer;
      if (!r || this.seen.has(r.id)) continue;
      this.seen.add(r.id);
      if (this.seen.size > 2000) this.seen = new Set([...this.seen].slice(-1000));
      if (this.firstPoll) continue;
      this.onMessage({ id: r.id, author: r.authorName?.simpleText || 'viewer', text: textOf(r.message?.runs) });
    }
    this.firstPoll = false;
    return wait;
  }

  async run() {
    let backoff = 5000;
    while (!this.stopped) {
      try {
        if (!this.continuation) { await this.init(); this.onStatus('connected'); }
        const wait = await this.poll();
        backoff = 5000;
        await new Promise((r) => setTimeout(r, wait));
      } catch (e) {
        this.continuation = null;
        this.onStatus('error: ' + e.message);
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 60000);
      }
    }
  }

  stop() { this.stopped = true; }
}

module.exports = { YouTubeChat, videoIdFrom };
