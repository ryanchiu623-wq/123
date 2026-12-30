// 註冊 /newyear、/newyear-button、/newyear-chat。需要 DISCORD_TOKEN、DISCORD_CLIENT_ID；有 DISCORD_GUILD_ID 時只註冊到該伺服器。
const { DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_GUILD_ID } = process.env;

if (!DISCORD_TOKEN || !DISCORD_CLIENT_ID) {
  console.error('缺少 DISCORD_TOKEN 或 DISCORD_CLIENT_ID');
  process.exit(1);
}

async function call(method, path, body) {
  const res = await fetch(`https://discord.com/api/v10/applications/${path}`, {
    method,
    headers: { Authorization: `Bot ${DISCORD_TOKEN}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) {
    console.error(`${method} ${path} 失敗：HTTP ${res.status}`, await res.text());
    process.exit(1);
  }
  return res.json();
}

const scope = DISCORD_GUILD_ID ? `/guilds/${DISCORD_GUILD_ID}` : '';
const app = await call('GET', '@me');
const ownerId = app.team?.owner_user_id ?? app.owner.id;

const commands = [
  { name: 'newyear', type: 1, description: '開啟 2027 跨年倒數' },
  {
    name: 'newyear-button',
    type: 1,
    description: '在這個頻道貼出「開啟跨年倒數」按鈕',
    default_member_permissions: '32', // 只有「管理伺服器」權限的人能用
  },
  {
    name: 'newyear-chat',
    type: 1,
    description: '管理倒數頁的聊天室（只有應用程式擁有者能用）',
    default_member_permissions: '32',
    options: [
      {
        type: 3,
        name: 'action',
        description: '要做什麼',
        required: true,
        // Worker 會比對冒號後面的擁有者 ID
        choices: [
          { name: '清空訊息', value: `clear:${ownerId}` },
          { name: '關閉聊天室', value: `close:${ownerId}` },
          { name: '開啟聊天室', value: `open:${ownerId}` },
        ],
      },
    ],
  },
];

// 用 POST（新增或更新同名指令），不用 PUT 整批覆寫，以免動到 Discord 自動建立的 Entry Point 指令
for (const command of commands) {
  await call('POST', `${DISCORD_CLIENT_ID}${scope}/commands`, command);
  console.log(`已註冊 /${command.name}（${DISCORD_GUILD_ID ? '指定伺服器' : '全域'}）`);
}
