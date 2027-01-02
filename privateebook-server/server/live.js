// 사용자별 실시간 이벤트 (SSE). AI 가 커넥터(MCP)로 남긴 코멘트처럼 다른 곳에서 생긴 변화를
// 그 사용자가 열어 둔 웹 화면에 바로 알린다. 화면은 GET /api/me/events 를 열어 두고 이벤트 이름으로 다시 그린다.
export function userLive() {
  const subs = new Map(); // userId → Set(res)

  function events(req, res, userId) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
      connection: 'keep-alive',
    });
    res.write('retry: 3000\n\n');
    let set = subs.get(userId);
    if (!set) subs.set(userId, (set = new Set()));
    set.add(res);
    res.write('event: hello\ndata: {}\n\n');
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      set.delete(res);
      if (!set.size) subs.delete(userId);
    });
  }

  function toUser(userId, event, data) {
    const set = subs.get(userId);
    if (!set) return;
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) res.write(msg);
  }

  return { events, toUser };
}
