// 註冊 /newyear 與 /newyear-button。需要 DISCORD_TOKEN、DISCORD_CLIENT_ID；有 DISCORD_GUILD_ID 時只註冊到該伺服器。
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
