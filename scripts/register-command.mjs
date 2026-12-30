// 註冊 /newyear 開頭的指令。需要 DISCORD_TOKEN、DISCORD_CLIENT_ID；有 DISCORD_GUILD_ID 時只註冊到該伺服器。
const { DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_GUILD_ID } = process.env;

if (!DISCORD_TOKEN || !DISCORD_CLIENT_ID) {
  console.error('缺少 DISCORD_TOKEN 或 DISCORD_CLIENT_ID');
  process.exit(1);
}

const scope = DISCORD_GUILD_ID ? `/guilds/${DISCORD_GUILD_ID}` : '';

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
    description: '管理倒數頁的聊天室（只有管理員能用）',
    default_member_permissions: '32',
    options: [
      {
        type: 3,
        name: 'action',
        description: '要做什麼',
        required: true,
        choices: [
          { name: '清空訊息', value: 'clear' },
          { name: '關閉聊天室', value: 'close' },
          { name: '開啟聊天室', value: 'open' },
        ],
      },
    ],
  },
  {
    // 朋友也要能登入，所以不限制伺服器權限；是不是管理員由 Worker 判斷
    name: 'newyear-admin',
    type: 1,
    description: '跨年倒數的管理員',
    options: [
      { type: 1, name: 'login', description: '取得管理員頁面的登入連結（只有你看得到）' },
      {
        type: 1,
        name: 'add',
        description: '把朋友設為管理員（只有擁有者能用）',
        options: [{ type: 6, name: 'user', description: '要設為管理員的人', required: true }],
      },
      {
        type: 1,
        name: 'remove',
        description: '移除管理員（只有擁有者能用）',
        options: [{ type: 6, name: 'user', description: '要移除的人', required: true }],
      },
    ],
  },
];

// 用 POST（新增或更新同名指令），不用 PUT 整批覆寫，以免動到 Discord 自動建立的 Entry Point 指令
for (const command of commands) {
  const res = await fetch(
    `https://discord.com/api/v10/applications/${DISCORD_CLIENT_ID}${scope}/commands`,
    {
      method: 'POST',
      headers: { Authorization: `Bot ${DISCORD_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    },
  );
  if (!res.ok) {
    console.error(`/${command.name} 註冊失敗：HTTP ${res.status}`, await res.text());
    process.exit(1);
  }
  console.log(`已註冊 /${command.name}（${DISCORD_GUILD_ID ? '指定伺服器' : '全域'}）`);
}
