const reads = new Set([
  "snapshot",
  "boards",
  "history",
  "checkpoints",
  "invites",
  "export",
]);
export function session({ receive, reset, notify, denied }) {
  const keys = new Map();
  let board,
    socket,
    retry,
    generation = 0,
    online = false,
    rev = -1;
  const current = () => ({ board, rev });
  function stop() {
    clearTimeout(retry);
    generation++;
    online = false;
    if (socket) {
      socket.onclose = socket.onmessage = null;
      socket.close();
      socket = null;
    }
  }
  function revoke() {
    stop();
    keys.delete(board);
    reset();
    denied(board);
  }
  function snapshot(s) {
    if (s.board !== board || s.rev < rev) return;
    rev = s.rev;
    receive(s);
  }
  async function request(op, data = {}, base = current()) {
    const epoch = generation;
    if (base.board !== board) return;
    const headers = { "Content-Type": "application/json" };
    if (keys.get(board)) headers.Authorization = "Bearer " + keys.get(board);
    if (!reads.has(op)) {
      if (!online) return notify("Дождитесь подключения к доске");
      headers["X-Atom-Revision"] = String(base.rev);
    }
    try {
      const r = await fetch("/" + op + "?board=" + encodeURIComponent(board), {
        method: "POST",
        headers,
        body: JSON.stringify(data),
      });
      const body = await r.json();
      if (epoch !== generation) return;
      if (!r.ok) {
        if (op === "snapshot" && [403, 404].includes(r.status)) {
          revoke();
          return;
        }
        if (r.status === 409 && op !== "snapshot") await refresh();
        if (epoch !== generation) return;
        notify(
          {
            history_empty: "Нет доступных шагов",
            checkpoint_limit: "Удалите старую точку восстановления",
            invite_limit: "Достигнут лимит приглашений",
          }[body.error] ||
            {
              409: "Доска изменилась. Сверьте изменения перед повтором",
              403: "Недостаточно прав",
              413: "Превышен размер данных",
              404: "Объект не найден",
            }[r.status] ||
            "Проверьте введённые данные",
        );
        return;
      }
      return body;
    } catch {
      if (epoch !== generation) return;
      notify("Нет ответа сервера. Проверьте состояние доски");
      if (op !== "snapshot") await refresh();
    }
  }
  async function refresh() {
    const state = await request("snapshot");
    if (state) snapshot(state);
    return state;
  }
  async function connect() {
    const epoch = generation;
    if (!(await refresh())) {
      if (epoch === generation) retry = setTimeout(connect, 1200);
      return;
    }
    if (epoch !== generation) return;
    const url = new URL("/", location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("v", "2");
    url.searchParams.set("board", board);
    const key = keys.get(board);
    socket = new WebSocket(url, key ? "atom." + key : undefined);
    socket.onclose = (e) => {
      if (e.code === 4003) return revoke();
      online = false;
      notify("Восстанавливаем соединение…");
      retry = setTimeout(connect, 1200);
    };
    socket.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.items) {
        online = true;
        snapshot(m);
        return;
      }
      if (m.rev !== undefined) {
        if (m.rev <= rev) return;
        if (m.rev !== rev + 1) {
          refresh();
          return;
        }
        rev = m.rev;
      }
      receive(m);
    };
  }
  function open(id, token) {
    stop();
    board = id;
    rev = -1;
    if (token) keys.set(id, token);
    history.replaceState(
      null,
      "",
      id === "main" ? "/" : "/?board=" + encodeURIComponent(id),
    );
    reset();
    connect();
  }
  return {
    request,
    open,
    current,
    known: () =>
      Array.from(keys, ([board, token]) => ({ board, token }))
        .filter((k) => k.board !== "main")
        .slice(-100),
    send: (p) => {
      if (online && socket?.readyState === 1) socket.send(JSON.stringify(p));
    },
  };
}
