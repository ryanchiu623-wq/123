const CODE_TTL_MS = 10 * 60 * 1000;

/**
 * 管理員名單與登入狀態。擁有者就是 Discord 應用程式的擁有者，其他管理員由擁有者新增。
 * data 會整份存進 Durable Object：friends 是新增的管理員，codes 是還沒用的登入代碼，sessions 是登入中的瀏覽器。
 */
export class Admins {
  constructor(ownerId, data = { friends: [], codes: new Map(), sessions: new Map() }) {
    this.ownerId = ownerId;
    this.data = data;
  }

  isOwner(id) {
    return Boolean(id) && id === this.ownerId;
  }

  isAdmin(id) {
    return this.isOwner(id) || this.data.friends.some((friend) => friend.id === id);
  }

  add(friend) {
    this.data.friends.push(friend);
  }

  /** 移除管理員，他的登入連結和登入中的瀏覽器一併失效。 */
  remove(id) {
    const { friends, codes, sessions } = this.data;
    this.data.friends = friends.filter((friend) => friend.id !== id);
    for (const keys of [codes, sessions]) {
      for (const [key, user] of keys) if (user.id === id) keys.delete(key);
    }
  }

  /** 產生只能用一次的登入代碼。 */
  createCode({ id, name }) {
    const { codes } = this.data;
    for (const [code, { expires }] of codes) if (expires <= Date.now()) codes.delete(code);
    const code = crypto.randomUUID();
    codes.set(code, { id, name, expires: Date.now() + CODE_TTL_MS });
    return code;
  }

  /** key 是登入代碼，或之前登入拿到的 token。回傳 { id, name, token }，失敗回傳 null。 */
  login(key) {
    const { codes, sessions } = this.data;
    const session = sessions.get(key);
    if (session) return { ...session, token: key };
    const code = codes.get(key);
    codes.delete(key);
    if (!code || code.expires <= Date.now()) return null;
    const user = { id: code.id, name: code.name };
    const token = crypto.randomUUID();
    sessions.set(token, user);
    return { ...user, token };
  }

  logout(token) {
    this.data.sessions.delete(token);
  }
}
