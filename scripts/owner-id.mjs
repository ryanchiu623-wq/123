// 印出 Discord 應用程式擁有者的使用者 ID。部署時寫進 Worker，用來認出管理員頁面的擁有者。
const res = await fetch('https://discord.com/api/v10/applications/@me', {
  headers: { Authorization: `Bot ${process.env.DISCORD_TOKEN}` },
});
if (!res.ok) {
  console.error(`讀不到應用程式資料：HTTP ${res.status}`);
  process.exit(1);
}
const { owner, team } = await res.json();
console.log(team?.owner_user_id ?? owner.id);
