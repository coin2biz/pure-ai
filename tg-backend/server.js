const express = require('express');
const TelegramBot = require('node-telegram-bot-api');
const mongoose = require('mongoose');
require('dotenv').config();
const app = express();
app.use((req, res, next) => {
res.header("Access-Control-Allow-Origin", "*");
res.header("Access-Control-Allow-Headers", "Content-Type");
res.header("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
if (req.method === "OPTIONS") return res.sendStatus(200);
next();
});
app.use(express.json());
app.use(express.static(__dirname));
const token = process.env.BOT_TOKEN;
const bot = new TelegramBot(token, { polling: true });
const ADMIN_ID = "6978164887";
const gramPending = {};
const AIWALLET_KEY = process.env.AIWALLET_KEY;
async function reportStart(userId) {
  try {
    await fetch("https://api.theaiwallet.com/pay/reportStart", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + AIWALLET_KEY },
      body: JSON.stringify({ user_id: userId })
    });
  } catch(e) { console.log("reportStart failed", e.message) }
}

// --- ADMIN PANEL ---
bot.onText(/\/admin/, async (msg) => {
  if (String(msg.from.id) !== String(ADMIN_ID)) return;
  const totalUsers = await User.countDocuments();
  const walletUsers = await User.countDocuments({ wallet: { $ne: "" } });
  bot.sendMessage(msg.chat.id, `ADMIN PANEL\nTotal Users: ${totalUsers}\nWallet Ready: ${walletUsers}\n\n/export - Get wallets CSV`);
});

bot.onText(/\/presale$/, async (msg) => {
  if (String(msg.from.id) !== String(ADMIN_ID)) return;
  const list = await User.find({ presaleAmount: { $gt: 0 } });
  let text = "📋 Total: " + list.length + "\n\n";
  list.forEach((u, i) => {
    text += (i + 1) + ". " + (u.username || u.telegramId) + " - " + u.presaleAmount + " USDT - " + u.presaleStatus + "\n";
  });
  bot.sendMessage(msg.chat.id, text);
});
bot.onText(/\/give (.+)/, async (msg, match) => {
  if (String(msg.from.id) !== String(ADMIN_ID)) return;
  let parts = match[1].split(" ");
  let userId = parts[0];
  let amount = parseInt(parts[1]);
  if (!userId || !amount) return bot.sendMessage(msg.chat.id, "Use: /give <UserID> <Amount>\nExample: /give 123456789 10000");
  let user = await getUser(userId);
  if (!user) return bot.sendMessage(msg.chat.id, "User not found!");
  user.balance += amount;
  await user.save();
  bot.sendMessage(msg.chat.id, `Done! ✅ ${amount} PURE sent to ${user.firstName || userId}\nNew Balance: ${user.balance} PURE`);
});
bot.onText(/\/send (.+)/, async (msg, match) => {
  if (String(msg.from.id) !== String(ADMIN_ID)) return;
  let parts = match[1].split(" ");
  let userId = parts[0];
  let text = parts.slice(1).join(" ");
  if (!userId || !text) return bot.sendMessage(msg.chat.id, "Use: /send <UserID> <Message>");
  bot.sendMessage(userId, text);
  bot.sendMessage(msg.chat.id, "Sent");
});
bot.onText(/\/export/, async (msg) => {
  if (String(msg.from.id) !== String(ADMIN_ID)) return;
  const users = await User.find({ wallet: { $ne: "" } }).select('userId firstName wallet balance -_id');
  let csv = "Name,User ID,Wallet,Balance\n";
  users.forEach(u => { csv += `${u.firstName || ""},${u.userId},${u.wallet},${u.balance}\n`; });
  await bot.sendMessage(msg.chat.id, csv);
});
bot.onText(/\/topref/, async (msg) => {
  if (String(msg.from.id) !== String(ADMIN_ID)) return;
  const users = await User.find().sort({ referrals: -1 }).limit(10);
  let text = "🏆 Top Referrals\n\n";
  users.forEach((u, i) => {
    text += `${i + 1}. ${u.userId} - ${u.referrals} refs\n`;
  });
  bot.sendMessage(msg.chat.id, text);
});
app.post('/api/save-name', async (req,res)=>{
  try{
    let user = await getUser(req.body.userId);
    if(req.body.firstName) user.firstName = req.body.firstName;
    await user.save();
    res.json({ok:true});
  }catch(e){ res.json({ok:false}); }
});

bot.onText(/\/broadcast ([\s\S]+)/, async (msg) => {
  const chatId = msg.from.id;
  if (String(chatId) !== String(ADMIN_ID)) return;

  const message = msg.text.replace('/broadcast', '').trim();
  if (!message) return bot.sendMessage(chatId, 'Message illa da!');

  const users = await User.find({}, "userId");
  let sent = 0;
  let failed = 0;

  for (const user of users) {
    try {
      await bot.sendMessage(user.userId, message);
      sent++;
    } catch (e) {
      failed++;
    }
    await new Promise(r => setTimeout(r, 50));
  }

  bot.sendMessage(chatId, `Broadcast Done! ✅\nSent: ${sent}\nFailed: ${failed}`);
});

app.get('/api/total-miners', async (req, res) => {
  try {
    let totalMiners = await User.countDocuments();
    let totalMinedData = await User.aggregate([{ $group: { _id: null, total: { $sum: "$mined" } } }]);
    let totalMined = totalMinedData.length > 0 ? totalMinedData[0].total : 0;
    res.json({ totalMiners, totalMined });
  } catch(e){ res.json({ totalMiners: 0, totalMined: 0 }); }
});

app.get('/api/top', async (req, res) => {
  try {
    let top = await User.find().sort({balance:-1}).limit(10);
    let list = top.map(u => ({ userId: u.userId, balance: u.balance, mined: u.mined, referrals: u.referrals }));
    res.json({ top: list });
  } catch(e){ res.json({ top: [] }); }
});

app.get('/api/payouts', async (req, res) => {
  try {
    const users = await User.find({ "WithdrawalHistory.status": "PAID" }).limit(50);
    let list = [];
    users.forEach(u => {
      (u.WithdrawalHistory || []).forEach(h => {
        if (h.status === "PAID") list.push({ user: String(u.userId).slice(-4), amount: h.amount, date: h.date, tx: h.tx || "" });
      });
    });
    res.json({ payouts: list.slice(-20).reverse() });
  } catch(e){ res.json({ payouts: [] }); }
});

app.get('/api/mine', async (req, res) => {
try {
let user = await getUser(req.query.userId); let now = Date.now();
if (user.lastMine && now - user.lastMine < 14400000) { let left = Math.ceil((14400000 - (now - user.lastMine)) / 3600000); return res.json({ ok: false, msg: "Wait " + left + "h to mine again" }); }
user.lastMine = now; user.balance += 50; user.mined += 50; await user.save();
res.json({ ok: true, balance: user.balance });
} catch(e){ res.json({ ok: false }); }
});
app.get('/api/watchad', async (req, res) => {
  try {
    let user = await getUser(req.query.userId);
    user.balance += 10;
    user.mined += 10;
    await user.save();
    res.json({ ok: true, balance: user.balance });
  } catch(e){ res.json({ ok: false }); }
});
app.get('/api/balance', async (req,res)=>{
  let user = await getUser(req.query.userId);
  res.json({ ok:true, balance: user.balance });
});

app.post('/api/add-balance', async (req, res) => {
try {
let user = await getUser(req.body.userId);
let amt = parseInt(req.body.amount) || 0;
user.balance += amt; user.mined += amt; await user.save();
res.json({ ok: true, balance: user.balance });
} catch(e){ res.json({ ok: false, balance: 0 }); }
});

app.post('/api/save-wallet', async (req, res) => {
try {
let user = await getUser(req.body.userId);
if(req.body.wallet) user.wallet = req.body.wallet;
await user.save();
res.json({ ok: true, wallet: user.wallet });
} catch(e){ res.json({ ok: false }); }
});

app.get('/api/history', async (req, res) => {
try {
let user = await getUser(req.query.userId);
res.json({ history: user.WithdrawalHistory || [], WithdrawalHistory: user.WithdrawalHistory || [] });
} catch(e){ res.json({ history: [] }); }
});
app.get('/api/latest-payouts', async (req, res) => {
  try{
    const all = await User.find({}, 'WithdrawalHistory');
    let list = [];
    all.forEach(u => {
      (u.WithdrawalHistory || []).forEach(h => {
        if(h.status === 'Paid' || h.status === 'PAID' || h.txHash){
          list.push(h);
        }
      });
    });
    list.sort((a,b) => new Date(b.date) - new Date(a.date));
    res.json(list.slice(0,20));
  }catch(e){ res.json([]); }
});
app.post('/api/withdraw', async (req, res) => {
try {
let user = await getUser(req.body.userId);
let amt = parseInt(req.body.amount) || 0;
if(req.body.wallet) user.wallet = req.body.wallet;
if (amt < 10000) return res.json({ ok: false, balance: user.balance, msg: "Min 10000 PURE" });
if (amt > user.balance) return res.json({ ok: false, balance: user.balance, msg: "Low Balance" });
let withdrawId = Date.now().toString();
if (!user.pendingWithdraws) user.pendingWithdraws = [];
user.pendingWithdraws.push({ id: withdrawId, amount: amt, wallet: user.wallet, status: 'PENDING', date: new Date() });
if (!user.WithdrawalHistory) user.WithdrawalHistory = [];
user.WithdrawalHistory.push({ amount: amt, wallet: user.wallet, date: new Date(), status: 'PENDING', txHash: '' });
await user.save();
try {
await bot.sendMessage(ADMIN_ID, `NEW WITHDRAW - APPROVE?\n\nUser ID: ${req.body.userId}\nAmount: ${amt} PURE\nWallet: ${user.wallet || "Not Set"}\nBalance: ${user.balance}\nID: ${withdrawId}`,
{ reply_markup: { inline_keyboard: [
[{ text: "APPROVE", callback_data: "approve_" + withdrawId + "_" + req.body.userId }],
[{ text: "REJECT", callback_data: "reject_" + withdrawId + "_" + req.body.userId }]
]}});
} catch(e) { console.log("Admin Notify Error", e.message); }
res.json({ ok: true, balance: user.balance, msg: "Withdraw Request Sent! Wait for admin approval." });
} catch(e){ res.json({ ok: false, msg: "Error" }); }
});

app.post('/api/fix-my-balance', async (req, res) => {
try { let user = await getUser(req.body.userId); res.json({ ok: true, balance: user.balance }); } catch(e){ res.json({ ok: false, balance: 0 }); }
});
console.log("Bot started @pureaitoken");
app.get('/reward', async (req, res) => {
try {
const userId = req.query.userId; if (!userId) return res.send("No user");
let user = await getUser(userId); user.balance += 10; await user.save();
try { bot.sendMessage(userId, "Ad Completed! +10 PURE added!\n/balance - Check balance"); } catch (e) {}
res.send("OK");
} catch (e) { console.log("Reward Error", e.message); res.send("Error"); }
});
mongoose.connect(process.env.MONGODB_URI).then(() => console.log("MongoDB Connected - Permanent Storage!")).catch(e => console.log("Mongo Error", e));
const UserSchema = new mongoose.Schema({
userId: { type: String, unique: true },
firstName: { type: String, default: "" },
balance: { type: Number, default: 0 },
referrals: { type: Number, default: 0 },
mined: { type: Number, default: 0 },
wallet: { type: String, default: "" },
referred: { type: Boolean, default: false },
newYearBonus: { type: Boolean, default: false },
lastMine: { type: Number, default: 0 },
lastDaily: { type: Date, default: null },
stakes: { type: Array, default: [] },
stakingState: { type: String, default: "" },
tempStakeAmount: { type: Number, default: 0 },
WithdrawalHistory: { type: Array, default: [] },
pendingWithdraws: { type: Array, default: [] },
pendingWithdraw: { type: Number, default: 0 },
pendingFee: { type: Number, default: 0 },
pendingUserGets: { type: Number, default: 0 },
presaleAmount: { type: Number, default: 0 },
presalePure: { type: Number, default: 0 },
presaleTxn: { type: String, default: "" },
presaleStatus: { type: String, default: "" },
gramStakeAmount: { type: Number, default: 0 },
gramStakeReturn: { type: Number, default: 0 },
gramStakeEnd: { type: String, default: "" },
gramStakeTxn: { type: String, default: "" },
gramStakeStatus: { type: String, default: "" }
});
const User = mongoose.model('User', UserSchema);
const uptimerPaymentWaiting = {};
const uptimerWaitingTxn = {};
const uptimerWaiting = {};
async function getUser(id) {
let user = await User.findOne({ userId: id.toString() });
if (!user) { user = await User.create({ userId: id.toString(), balance: 10 }); }
return user;
}
bot.onText(/\/start(?: (.+))?/, async (msg, match) => {
const chatId = msg.chat.id; const userId = msg.from.id; const referredBy = match[1];
let user = await getUser(userId);
await reportStart(userId);
user.firstName = msg.from.first_name || user.firstName || "";
await user.save();
if (referredBy && referredBy != userId && !user.referred) {
user.referred = true; await user.save();
let refUser = await getUser(referredBy); refUser.referrals += 1; refUser.balance += 50; await refUser.save();
try { bot.sendMessage(referredBy, "🎉New referral! +50 PURE"); } catch(e) {}
}
bot.sendMessage(chatId, "🙏 Welcome to PURE AI Token!\n\nMine, Refer, Earn. Web3 Revolution!\n\n🚀 Upcoming:\n🌐 PURE NATIVE NETWORK\n💱 PURE DEX\n🛠 PURE DEPLOY (Token Launch)\n\n💳 ALL EVM WALLET SUPPORTED", {
  reply_markup: {
    inline_keyboard: [
      [{ text: "🔥 ICO Presale PURE Chain", callback_data: "menu_presale", style: "success" }],
      [{ text: "🎉 New Year Bonus 25,000 PURE", callback_data: "bonus_claim", style: "success" }],
      [{ text: "💎 GRAM Staking 40% APY", callback_data: "menu_gram_staking", style: "primary" }],
      [{ text: "👤 Profile", callback_data: "menu_profile" }, { text: "⛏️ Mine", callback_data: "menu_mine" }, { text: "🎁 Daily", callback_data: "menu_daily" }],
      [{ text: "🛒 Buy", callback_data: "menu_buy" }, { text: "⏱️ Uptimer", callback_data: "menu_uptimer" }],
      [{ text: "🚀 Hosting", callback_data: "menu_hosting" }, { text: "💬 Support", callback_data: "menu_support" }],
      [{ text: "💰 Wallet", callback_data: "menu_wallet" }, { text: "🎁 Referral", callback_data: "menu_referral" }],
      [{ text: "📊 Staking", callback_data: "menu_staking" }, { text: "🏆 Top", callback_data: "menu_top" }],
      [{ text: "📈 Stats", callback_data: "menu_stats" }, { text: "🚀 Upgrade", callback_data: "menu_upgrade" }],
      [{ text: "🤝 Partnership Offer $100", callback_data: "menu_partnership", style: "success" }]
    ]
  }
});
});
bot.onText(/\/buy/, async (msg) => {
  const chatId = msg.chat.id;
  await bot.sendMessage(chatId,
    "🔥 Buy $PURE on DeDust\n\nHold 25,000 $PURE = Get 25,000 $PURE FREE\n\n👇 Click Below to Buy",
    {
      reply_markup: {
        inline_keyboard: [[
          { text: "🛒 Buy Now on DeDust", url: "https://dedust.io/coins/EQAS3BU-wKhd97ESu2HGodWYhh-yA6VBoC9gl4vEYz4LtxIf" }
        ]]
      }
    }
  );
});
let uptimerMonitors = {};
async function startMonitoring(userId, url) {
  if (uptimerMonitors[userId]?.intervalId) clearInterval(uptimerMonitors[userId].intervalId);
  let check = async () => {
    try {
      let res = await fetch(url);
      if (res.status >= 500) await bot.sendMessage(userId, "⚠️ DOWN: " + url);
    } catch (e) {
      await bot.sendMessage(userId, "⚠️ DOWN: " + url);
    }
  };
  check();
  uptimerMonitors[userId] = { url, intervalId: setInterval(check, 5 * 60 * 1000) };
}
bot.onText(/\/uptimer/, (msg) => {
  const chatId = msg.chat.id;
  bot.sendMessage(chatId, 'Choose Type:', {
    reply_markup: {
      inline_keyboard: [
        [{ text: "Website", callback_data: "type_website" }],
        [{ text: "Bot", callback_data: "type_bot" }]
      ]
    }
  });
});
[{ text: "🌐 Website Monitoring Now", callback_data: "type_website" }],
[{ text: "🤖 Bot Monitoring Now", callback_data: "type_bot" }]
const Jimp = require('jimp');
const axios = require('axios');
bot.onText(/\/card/, async (msg) => {
try {
let user = await getUser(msg.from.id); let totalStaked = 0;
if (user.stakes && user.stakes.length > 0) { user.stakes.forEach(s => { if (!s.claimed) totalStaked += s.amount; }); }
if (totalStaked < 5000) { return bot.sendMessage(msg.chat.id, "Minimum 5000 PURE stake required."); }
let name = msg.from.first_name || "USER"; let idText = "PURE" + msg.from.id; let stakeText = totalStaked + " PURE";
let CARD_TEMPLATE = "https://files.catbox.moe/9x2ec2.jpg";
let caption = `Holder : ${name}\nID : ${idText}\nStake : ${stakeText}\nStatus : ACTIVE\nType : LIVE Virtual Card`;
await bot.sendPhoto(msg.chat.id, CARD_TEMPLATE, { caption: caption });
} catch (e) { console.log("CARD ERROR:", e.message); return bot.sendMessage(msg.chat.id, "Card send failed, try again."); }
});
bot.onText(/\/mine/, async (msg) => {
let user = await getUser(msg.from.id); let now = Date.now();
if (user.lastMine && now - user.lastMine < 14400000) { return bot.sendMessage(msg.chat.id, "Wait 4 hour to mine again! You got 50 PURE\n\n💎 GRAM Staking - 40% APY!\nStake 5 GRAM & earn passive rewards 🚀", { reply_markup: { inline_keyboard: [[{ text: "💎 Stake GRAM - 40% APY", callback_data: "menu_gram_staking" }]] } }); }
user.lastMine = now; user.balance += 50; user.mined += 50; await user.save();
bot.sendMessage(msg.chat.id, "Mined 50 PURE! Balance: " + user.balance + "\n\n💎 GRAM Staking - 40% APY!\nStake 5 GRAM & earn passive rewards 🚀", { reply_markup: { inline_keyboard: [[{ text: "💎 Stake GRAM - 40% APY", callback_data: "menu_gram_staking" }]] } });
});
bot.onText(/\/watchad/, async (msg) => {
try {
let user = await getUser(msg.from.id);
let today = new Date().toDateString();
if(user.lastWatchDate !== today){ user.watchToday = 0; user.lastWatchDate = today; }
if(user.watchToday >= 100){ return bot.sendMessage(msg.chat.id, "Today 100/100 done! Come back tomorrow!"); }
user.watchToday = (user.watchToday || 0) + 1;
user.balance += 10;
user.mined += 10;
await user.save();
bot.sendMessage(msg.chat.id, "Watch Ad Done! +10 PURE\n\nToday: " + user.watchToday + "/100\nBalance: " + user.balance + " PURE");
} catch(e){ console.log(e); }
});
bot.onText(/\/balance/, async (msg) => { let u = await getUser(msg.from.id); bot.sendMessage(msg.chat.id, "Balance: " + u.balance + " PURE\nMined: " + u.mined + "\nReferrals: " + u.referrals); });
bot.onText(/\/referral/, async (msg) => { let userId = msg.from.id; await getUser(userId); let link = "https://t.me/pureaitoken_bot?start=" + userId; bot.sendMessage(msg.chat.id, "Your link:\n" + link + "\n\nEarn 50 PURE per referral!"); });
bot.onText(/\/top/, async (msg) => { let top = await User.find().sort({balance:-1}).limit(10); let t = "TOP 10 PURE HOLDERS\n\n"; for(let i=0;i<top.length;i++){ t += (i+1) + ". User " + String(top[i].userId).slice(-4) + " - " + top[i].balance + " PURE\n"; } bot.sendMessage(msg.chat.id, t); });
bot.onText(/\/stats/, async (msg) => { let totalMiners = await User.countDocuments(); let totalMinedData = await User.aggregate([{ $group: { _id: null, total: { $sum: "$mined" } } }]); let totalMined = totalMinedData.length > 0 ? totalMinedData[0].total : 0; bot.sendMessage(msg.chat.id, `PURE AI TOKEN - Live Stats\n\nTotal Miners: ${totalMiners.toLocaleString()}\nTotal Mined: ${totalMined.toLocaleString()} PURE\nJoin & Mine 50 PURE Every 4 hours!`); });
bot.onText(/\/daily/, async (msg) => {
try {
let user = await getUser(msg.from.id); let now = Date.now();
if(user.lastDaily){ let diff = now - new Date(user.lastDaily).getTime(); if(diff < 24*60*60*1000){ let hoursLeft = Math.ceil((24*60*60*1000 - diff) / (1000*60*60)); return bot.sendMessage(msg.chat.id, "Already claimed! Come back after " + hoursLeft + " hours!"); } }
user.balance += 50; user.lastDaily = new Date(); await user.save(); bot.sendMessage(msg.chat.id, "DAILY BONUS CLAIMED! +50 PURE!\n\nNew Balance: " + user.balance + " PURE\nCome back tomorrow!");
} catch(e){ console.log(e); }
});
bot.onText(/\/profile/, async (msg) => {
let user = await getUser(msg.from.id);
let username = msg.from.username ? '@' + msg.from.username : 'No username';
let staked = (user.stakes || []).reduce((a,s) => a + (s.amount || 0), 0);
bot.sendMessage(msg.chat.id, `👤 MY PROFILE\n\nUsername: ${username}\nID: ${msg.from.id}\n💰 Balance: ${user.balance || 0} PURE\n👥 Referrals: ${user.referrals || user.referralCount || 0}\n🔒 Staked: ${staked} PURE\n👛 Wallet: ${user.wallet || 'Not Connected'}\n🚀 Presale Investment: ${user.presaleInvestment || user.presale || 0} TON\n💎 Gram Investment: ${user.gramInvestment || user.gram || 0} TON (40% APY)`);
});
bot.onText(/\/stake/, async (msg) => {
let user = await getUser(msg.from.id); let args = msg.text.split(" ");
if(args.length >= 3){ let amt = parseInt(args[1]); let d = parseInt(args[2]); return doStake(msg.chat.id, user, amt, d); }
user.stakingState = "awaiting_amount"; await user.save(); bot.sendMessage(msg.chat.id, `PURE STAKING\nBalance: ${user.balance} PURE\nMin: 5000\n\nAmount :\nEx: 5000`, {parse_mode:"Markdown"});
});
bot.onText(/\/staking/, async (msg) => {
let user = await getUser(msg.from.id); if(!user.stakes || user.stakes.length==0) return bot.sendMessage(msg.chat.id, "No stakes! /stake");
let txt = `YOUR STAKES\n\n`; user.stakes.forEach((s,i)=>{ let matured = Date.now() >= s.end; let st = s.claimed ? "CLAIMED" : matured ? "READY /unstake" : "LOCKED"; txt+=`${i+1}. ${s.amount} | ${s.days}D | +${s.reward} | ${st}\n\n`; }); bot.sendMessage(msg.chat.id, txt, {parse_mode:"Markdown"});
});
bot.onText(/\/unstake/, async (msg) => {
let user = await getUser(msg.from.id); let claimable = user.stakes.filter(s=>!s.claimed && Date.now()>=s.end);
if(claimable.length==0) return bot.sendMessage(msg.chat.id, "No matured stakes! /staking check");
let total=0; claimable.forEach(s=>{total+=s.total; s.claimed=true;}); user.balance+=total; user.stakes=user.stakes.filter(s=>!s.claimed); user.markModified('stakes'); await user.save(); bot.sendMessage(msg.chat.id, `UNSTAKED!\n+${total} PURE added to balance!\n/balance check`, {parse_mode:"Markdown"});
});
async function doStake(chatId, user, amount, days){
if(amount < 5000) return bot.sendMessage(chatId, "Min 5000 PURE!");
if(amount > user.balance) return bot.sendMessage(chatId, `Balance low! Have ${user.balance}`);
if(![7,30,100].includes(days)) return bot.sendMessage(chatId, "Days: 7, 30 or 100 only");
let rates = {7:0.10,30:0.40,100:2.0}; let reward = amount * rates[days]; let total = amount + reward;
user.balance -= amount; user.stakes.push({amount, reward, total, days, start: Date.now(), end: Date.now() + days*86400000, claimed:false}); user.stakingState=""; user.tempStakeAmount=0; await user.save();
bot.sendMessage(chatId, `STAKED!\nAmount: ${amount}\nLock: ${days}D\nReward: ${reward} (${rates[days]*100}%)\nReturn: ${total}\n\n/staking`, {parse_mode:"Markdown"});
}
bot.on("message", async (msg) => {
if (global.presaleState && global.presaleState[msg.from.id]) return;
if(!msg.text || msg.text.startsWith("/")) return;
if (gramPending[msg.from.id]) { const amt = gramPending[msg.from.id]; const txn = msg.text.trim(); delete gramPending[msg.from.id]; await bot.sendMessage(msg.chat.id, "⏳ Payment submitted!\n\nAdmin will verify your TXN ID and approve shortly."); await bot.sendMessage(ADMIN_ID, `💎 New GRAM Staking\n\nUser: @${msg.from.username || 'no_username'}\nUser ID: ${msg.from.id}\nAmount: ${amt} GRAM\nReturn: ${Number(amt) * 1.4} GRAM after 1 year\nTXN ID: ${txn}`, { reply_markup: { inline_keyboard: [[{ text: "✅ Approve", callback_data: `gram_approve_${msg.from.id}_${amt}`, style: "success" }, { text: "❌ Reject", callback_data: `gram_reject_${msg.from.id}_${amt}`, style: "danger" }]] } }); return; }
if (uptimerWaitingTxn[msg.chat.id]) {
  const txn = msg.text.trim();
  delete uptimerWaitingTxn[msg.chat.id];
  const data = uptimerPaymentWaiting[msg.chat.id];
  if (!data) return;

  await bot.sendMessage(ADMIN_ID,
    "🔔 UPTIMER PAYMENT APPROVAL\n\n" +
    "User ID: " + msg.chat.id + "\n" +
    "URL: " + data.url + "\n" +
    "Plan: " + data.planName + " - " + data.amount + " TON\n" +
    "Validity: " + data.days + " Days\n" +
    "TXN: " + txn,
    {
      reply_markup: {
        inline_keyboard: [
          [{ text: "✅ Approve", callback_data: "approveUp_" + msg.chat.id }],
          [{ text: "❌ Reject", callback_data: "rejectUp_" + msg.chat.id }],
          [{ text: "📞 Contact User", url: "tg://user?id=" + msg.chat.id }]
        ]
      }
    }
  );

  return bot.sendMessage(msg.chat.id, "⏳ TXN submitted to admin approval. Wait for approval.");
}
if (uptimerWaiting[msg.chat.id]) {
  const url = msg.text;
  if (!url.startsWith("https://t.me/") && !url.startsWith("https://") && !url.startsWith("http://")) {
  return bot.sendMessage(msg.chat.id, "❌ Please send correct Bot / Website URL. Example: https://t.me/yourbot");
  }
  delete uptimerWaiting[msg.chat.id];
  uptimerPaymentWaiting[msg.chat.id] = url;

  return bot.sendMessage(msg.chat.id, "💳 Choose Your Plan for: " + url, {
    reply_markup: {
      inline_keyboard: [
        [{ text: "1 Year - 10 TON", callback_data: "uptimerPlan_12" }]
      ]
    }
  });
}

let user = await getUser(msg.from.id); if(!user.stakingState) return;
if(user.stakingState=="awaiting_amount"){
let amt = parseInt(msg.text); if(isNaN(amt)||amt<5000) return bot.sendMessage(msg.chat.id, "Min 5000! Send valid amount");
if(amt>user.balance) return bot.sendMessage(msg.chat.id, `Low balance! ${user.balance} only`);
user.tempStakeAmount=amt; user.stakingState="awaiting_days"; await user.save();
return bot.sendMessage(msg.chat.id, `Amount: ${amt}\n\nLock choose:\n1 - 7 Days (10%)\n2 - 30 Days (40%)\n3 - 100 Days (200%)\n\nType 1, 2 or 3`);
}
if(user.stakingState=="awaiting_days"){
let map={"1":7,"2":30,"3":100}; let d=map[msg.text.trim()];
if(!d) return bot.sendMessage(msg.chat.id, "1, 2 or 3 only!");
let amt=user.tempStakeAmount; user.stakingState=""; user.tempStakeAmount=0; await user.save();
return doStake(msg.chat.id, user, amt, d);
}
});
bot.onText(/\/withdraw/, async (msg) => {
let u = await getUser(msg.from.id);
if (u.balance < 10000) { return bot.sendMessage(msg.chat.id, "Your balance is " + u.balance + " PURE.\nMinimum withdraw is 10000 PURE.\nYou need " + (10000 - u.balance) + " more PURE to withdraw.") }
if (!u.wallet) return bot.sendMessage(msg.chat.id, "First set wallet - Use /wallet to send wallet");
global.waitingTxn = global.waitingTxn || new Map();
global.waitingTxn.set(msg.from.id, true);
bot.sendMessage(msg.chat.id, "Pay 1.2 TON fee to admin wallet:\nUQAEDooFclpORMBH4KHniCJq1O46wEyJ1hGzudZjXpR4P6Bg\n\nAfter payment, send TXN ID here.");
})
bot.on('message', async (msg) => {
if (!msg.text || msg.text.startsWith('/')) return;
if (!global.waitingTxn || !global.waitingTxn.get(msg.from.id)) return;
global.waitingTxn.delete(msg.from.id);
let txnId = msg.text.trim();
let u = await getUser(msg.from.id);
let withdrawId = Date.now().toString();
if (!u.pendingWithdraws) u.pendingWithdraws = [];
u.pendingWithdraws.push({ id: withdrawId, amount: 10000, wallet: u.wallet, status: 'PENDING', date: new Date() });
await u.save();
try { await bot.sendMessage(ADMIN_ID, `NEW WITHDRAW - APPROVE?\n\nUser ID: ${msg.from.id}\nName: ${msg.from.first_name}\nAmount: 10000 PURE\nWallet: ${u.wallet}\nTXN ID: ${txnId}\nID: ${withdrawId}`, { reply_markup: { inline_keyboard: [[{ text: "✅ APPROVE", style: "success", callback_data: "approve_" + withdrawId + "_" + msg.from.id }],[{ text: "❌ REJECT", style: "danger", callback_data: "reject_" + withdrawId + "_" + msg.from.id }],[{ text: "👤 CONTACT USER", style: "primary", url: "tg://user?id=" + msg.from.id }]]}}); } catch(e) {}
bot.sendMessage(msg.chat.id, "TXN ID received. Admin will check and approve.");
});
bot.onText(/\/confirm_wallet/, async (msg) => {
let u = await getUser(msg.from.id); if (!u.wallet) { return bot.sendMessage(msg.chat.id, "First send your wallet with /wallet command") }
let withdrawAmount = 10000; let feeTon = "0.1 TON";
bot.sendMessage(msg.chat.id, "Confirm Your Withdrawal\n\nWallet - " + u.wallet + "\nAmount - " + withdrawAmount + " PURE\nFee - " + feeTon + "\nYou will get - " + withdrawAmount + " PURE\n\nWallet is correct. Pay 0.1 TON fee to admin wallet.\nAdmin Wallet - UQAEDooFclpORMBH4KHniCJq1O46wEyJ1hGzudZjXpR4P6Bg \n\nAfter payment, send screenshot to admin.", { reply_markup: { inline_keyboard: [[{ text: "Confirm Withdraw", callback_data: "confirm_withdraw" }],[{ text: "Change Wallet", callback_data: "change_wallet" }]] } })
})
bot.on('callback_query', async (q) => { const d = q.data || ""; if (d.startsWith('approvePresale_') || d.startsWith('rejectPresale_')) { const uid = d.split('_')[1]; const u = await getUser(uid); u.presaleStatus = d.startsWith('approve') ? 'Approved' : 'Rejected'; await u.save(); } });
bot.on("callback_query", async (query) => {
let msg = query.message; let data = query.data || "";
if (data === 'menu_presale') { await bot.sendMessage(query.message.chat.id, "🔥 ICO Presale\n\n💰 Price: 1 PURE = 0.01 USDT\n🎯 Target: 25,000 USDT\n\nExample: 100 USDT = 10,000 PURE", { reply_markup: { inline_keyboard: [[{ text: "🔥 Join Presale", callback_data: "presale_join" }], [{ text: "📊 My Allocation", callback_data: "presale_allocation" }]] } }); return; }
if (data === 'menu_exchange') { await bot.sendMessage(query.message.chat.id, "🔄 EXCHANGE OFFER - COMING SOON\n\nOld PURE Holders, Get Ready!\n\n✅ 100% Exchange Offer\n✅ Old PURE → Native PURE\n✅ All EVM Wallets Supported\n\n⏳ Launching Soon...\nStay Tuned!"); return; }
if (data === 'presale_join') { if (!global.presaleState) global.presaleState = {}; global.presaleState[query.from.id] = { step: 'amount' }; await bot.sendMessage(query.message.chat.id, "💰 Select amount in USDT", {reply_markup:{inline_keyboard:[[{text:"💰 10 USDT",callback_data:"presale_amt_10"},{text:"💰 50 USDT",callback_data:"presale_amt_50"}],[{text:"💰 100 USDT",callback_data:"presale_amt_100"},{text:"💰 500 USDT",callback_data:"presale_amt_500"}],[{text:"✏️ Custom Amount",callback_data:"presale_amt_custom"}]]}}); return; }
if (data.startsWith('presale_amt_')) { let amt = data.split('_')[2]; if (amt === 'custom') { await bot.sendMessage(query.message.chat.id, "💰 Enter amount in USDT\n\nExample: 100"); return; } let u = await getUser(query.from.id); u.stakingState = null; u.presaleState = {step:'amount'}; await u.save(); bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:amt}}); return; }
if (data === 'bonus_claim') { let u = await getUser(query.from.id); if (u.newYearBonus) { await bot.sendMessage(query.message.chat.id, "🎁 New Year Bonus already claimed!"); return; } u.newYearBonus = true; u.balance += 25000; await u.save(); await bot.sendMessage(query.message.chat.id, "🎉 *Happy New Year!*\n\n🎁 Bonus claimed: *25,000 PURE*\n💰 New Balance: *" + u.balance.toLocaleString() + " PURE*", {parse_mode:"Markdown"}); return; }
if (data === 'presale_confirm') { const s = global.presaleState && global.presaleState[query.from.id]; if (!s) { await bot.sendMessage(query.message.chat.id, "❌ Session expired. Please try again."); return; } s.step = 'txn'; await bot.sendMessage(query.message.chat.id, `✅ Confirmed\n\n💰 Send ${s.amount} USDT (BEP20)\n🪙 You will receive: ${s.pure.toLocaleString()} PURE\n\n📥 Wallet Address:\n0xf554432757df32d466582faa3daa54e8a03fea82\n\n⚠️ Send only USDT on BEP20 network.\n\nAfter payment, paste your TXN ID here:`); return; }
if (data.startsWith('approvePresale_')) { const uid = data.split('_')[1]; const app = global.presaleApps && global.presaleApps[uid]; if (app) { app.status = 'Approved'; await bot.sendMessage(uid, `✅ Presale Approved!\n\n💰 Amount: ${app.amount} USDT\n🪙 Your Allocation: ${app.pure.toLocaleString()} PURE\n📊 Status: Approved`); } await bot.answerCallbackQuery(query.id, { text: "✅ Approved" }); return; }
if (data.startsWith('rejectPresale_')) { const uid = data.split('_')[1]; const app = global.presaleApps && global.presaleApps[uid]; if (app) { app.status = 'Rejected'; await bot.sendMessage(uid, `❌ Presale Rejected\n\n💰 Amount: ${app.amount} USDT\n📊 Status: Rejected\n\nPlease contact support.`); } await bot.answerCallbackQuery(query.id, { text: "❌ Rejected" }); return; }
if (data === 'presale_allocation') { const u = await getUser(query.from.id); if (!u.presaleStatus) { await bot.sendMessage(query.message.chat.id, "📊 My Allocation\n\nNo presale application yet."); } else { await bot.sendMessage(query.message.chat.id, `📊 My Allocation\n\n💰 Amount: ${u.presaleAmount} USDT\n🪙 Allocation: ${u.presalePure.toLocaleString()} PURE\n📊 Status: ${u.presaleStatus}`); } await bot.answerCallbackQuery(query.id); return; }
if (data === 'menu_profile') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/profile'}}); return; }
if (data === 'menu_mine') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/mine'}}); return; }
if (data === 'menu_daily') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/daily'}}); return; }
if (data === 'menu_buy') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/buy'}}); return; }
if (data === 'menu_uptimer') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/uptimer'}}); return; }
if (data === 'menu_hosting') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/hosting'}}); return; } 
if (data === 'menu_support') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/support'}}); return; }
if (data === 'menu_wallet') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/wallet'}}); return; }
if (data === 'menu_staking') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/stake'}}); return; }
if (data === 'menu_referral') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/referral'}}); return; }
if (data === 'menu_top') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/top'}}); return; }
if (data === 'menu_gram_staking') { await bot.sendMessage(msg.chat.id, "💎 GRAM Staking\n\n📈 APY: 40%\n⏳ Duration: 1 Year\n💰 Minimum: 5 GRAM", { reply_markup: { inline_keyboard: [[{ text: "🚀 Stake Now", callback_data: "gram_stake_now", style: "primary" }], [{ text: "📊 My Staking", callback_data: "gram_my", style: "primary" }, { text: "💸 Claim GRAM", callback_data: "gram_claim", style: "success" }]] } }); return; }
if (data === 'gram_stake_now') { await bot.sendMessage(msg.chat.id, "💎 GRAM Staking\n\n📈 APY: 40% | ⏳ 1 Year\n\nSelect your stake amount:", { reply_markup: { inline_keyboard: [[{ text: "5 GRAM", callback_data: "gram_amt_5", style: "primary" }, { text: "10 GRAM", callback_data: "gram_amt_10", style: "primary" }, { text: "25 GRAM", callback_data: "gram_amt_25", style: "primary" }], [{ text: "50 GRAM", callback_data: "gram_amt_50", style: "primary" }, { text: "100 GRAM", callback_data: "gram_amt_100", style: "primary" }, { text: "250 GRAM", callback_data: "gram_amt_250", style: "primary" }]] } }); return; }
if (data.startsWith('gram_amt_')) { const amt = Number(data.replace('gram_amt_', '')); const total = amt * 1.4; await bot.sendMessage(msg.chat.id, `💎 GRAM Staking\n\nSend exactly ${amt} GRAM to this address:\n\n\`UQCiaxkBjc3BYLxcw4Zf63CmEx0SI7jfA8bkS29dSrvhig0V\`\n\n📈 APY: 40%\n⏳ Duration: 1 Year\n💰 You will receive: ${total} GRAM`, { parse_mode: "Markdown", reply_markup: { inline_keyboard: [[{ text: "✅ I Have Paid", callback_data: `gram_paid_${amt}`, style: "success" }]] } }); return; }
if (data.startsWith('gram_paid_')) { const amt = data.replace('gram_paid_', ''); gramPending[query.from.id] = amt; await bot.sendMessage(msg.chat.id, "🧾 Please send your TXN ID / TX Hash now:"); return; }
if (data.startsWith('gram_approve_')) { if (String(query.from.id) !== String(ADMIN_ID)) return; const p = data.split('_'); const uid = p[2]; const amt = Number(p[3]); const end = new Date(Date.now() + 365*24*60*60*1000).toDateString(); let user = await getUser(uid); user.gramStakeAmount = (user.gramStakeAmount || 0) + amt; user.gramStakeReturn = (user.gramStakeReturn || 0) + amt * 1.4; user.gramStakeEnd = end; user.gramStakeStatus = "active"; await user.save(); await bot.sendMessage(uid, `✅ Staking Activated!\n\n💎 Amount: ${amt} GRAM\n📈 APY: 40%\n💰 You will receive: ${amt * 1.4} GRAM\n📅 Unlock Date: ${end}`, { reply_markup: { inline_keyboard: [[{ text: "📊 My Staking", callback_data: "gram_my" }]] } }); await bot.sendMessage(ADMIN_ID, `✅ Approved ${amt} GRAM for user ${uid}`); return; }
if (data.startsWith('gram_reject_')) { if (String(query.from.id) !== String(ADMIN_ID)) return; const p = data.split('_'); await bot.sendMessage(p[2], "❌ Payment not verified.\n\nPlease contact admin."); await bot.sendMessage(ADMIN_ID, `❌ Rejected user ${p[2]}`); return; }
if (data === 'gram_my') { let user = await getUser(query.from.id); if (!user.gramStakeAmount) { await bot.sendMessage(msg.chat.id, "📊 My GRAM Staking\n\nNo active staking found."); } else { const canClaim = user.gramStakeStatus === "active" && Date.now() >= new Date(user.gramStakeEnd).getTime(); await bot.sendMessage(msg.chat.id, `📊 My GRAM Staking\n\n💎 Staked: ${user.gramStakeAmount} GRAM\n📈 APY: 40%\n💰 You will receive: ${user.gramStakeReturn} GRAM\n📅 Unlock Date: ${user.gramStakeEnd}\n✅ Status: ${user.gramStakeStatus}`, canClaim ? { reply_markup: { inline_keyboard: [[{ text: "💸 Claim GRAM", callback_data: "gram_claim", style: "primary" }]] } } : {}); } return; }
if (data === 'gram_claim') { let user = await getUser(query.from.id); if (!user.gramStakeAmount) { await bot.sendMessage(msg.chat.id, "📊 No active GRAM staking found."); } else if (user.gramStakeStatus === "claim_pending") { await bot.sendMessage(msg.chat.id, "⏳ Claim already submitted. Waiting for admin approval."); } else if (user.gramStakeStatus === "completed") { await bot.sendMessage(msg.chat.id, "✅ Already claimed."); } else if (Date.now() < new Date(user.gramStakeEnd).getTime()) { await bot.sendMessage(msg.chat.id, `⏳ Wait Period\n\nYour staking is not completed yet.\n📅 Unlock Date: ${user.gramStakeEnd}\n💰 You will receive: ${user.gramStakeReturn} GRAM`); } else { await updateUser(query.from.id, { gramStakeStatus: "claim_pending", gramClaimWaiting: false }); await bot.sendMessage(ADMIN_ID, `💸 GRAM Claim Request\n\n👤 Username: @${query.from.username || "no_username"}\n🆔 Telegram ID: ${query.from.id}\n💰 Claim Amount: ${user.gramStakeReturn} GRAM`, { reply_markup: { inline_keyboard: [[{ text: "✅ Approve Claim", callback_data: `gram_claim_approve_${query.from.id}`, style: "primary" }, { text: "❌ Reject", callback_data: `gram_claim_reject_${query.from.id}`, style: "danger" }]] } }); await bot.sendMessage(msg.chat.id, "✅ Claim submitted. Waiting for admin approval."); } return; }
if (data.startsWith('gram_claim_approve_')) { const targetId = data.replace('gram_claim_approve_', ''); let user = await getUser(targetId); await updateUser(targetId, { gramStakeStatus: "completed" }); await bot.sendMessage(targetId, `✅ Claim Approved!\n\n💰 ${user.gramStakeReturn} GRAM will be sent to your registered wallet.`); await bot.sendMessage(msg.chat.id, `✅ Claim approved for ID: ${targetId}\n💰 Amount: ${user.gramStakeReturn} GRAM`); return; }
if (data.startsWith('gram_claim_reject_')) { const targetId = data.replace('gram_claim_reject_', ''); await updateUser(targetId, { gramStakeStatus: "active" }); await bot.sendMessage(targetId, "❌ Claim rejected. Please contact admin."); await bot.sendMessage(msg.chat.id, `❌ Claim rejected for ID: ${targetId}`); return; }
if (data === 'menu_stats') { bot.processUpdate({update_id:Date.now(),message:{message_id:Date.now(),from:query.from,chat:query.message.chat,date:Math.floor(Date.now()/1000),text:'/stats'}}); return; }
if (data === 'menu_partnership') { await bot.sendMessage(query.message.chat.id, "🤝 Partnership Offer: $100\n⚡ First 25 Members Only!\n\nWould you like to invest?", { reply_markup: { inline_keyboard: [[{ text: "$100", callback_data: "partner_100" }, { text: "$250", callback_data: "partner_250" }, { text: "$500", callback_data: "partner_500" }]] } }); return; }
if (data === 'partner_100' || data === 'partner_250' || data === 'partner_500') { const amt = data.split('_')[1]; global.partnerState = global.partnerState || {}; global.partnerState[query.from.id] = { amount: amt, step: 'txn' }; await bot.sendMessage(query.message.chat.id, `Send $${amt} USDT (BEP20) to:\n\n0xf554432757df32d466582faa3daa54e8a03fea82\n\nPaste your TXN ID:`, { reply_markup: { inline_keyboard: [[{ text: "📋 Copy Address", copy_text: { text: "0xf554432757df32d466582faa3daa54e8a03fea82" } }]] } }); return; }
if (data === 'partner_paid') { const s = global.partnerState && global.partnerState[query.from.id]; if (!s) return; if (!global.partnerApps) global.partnerApps = {}; global.partnerApps[query.from.id] = s; await bot.sendMessage(ADMIN_ID, `🔔 Partnership Verification\nUser: @${query.from.username || ''} (${query.from.id})\nAmount: $${s.amount}\nTXN ID: ${s.txn}`, { reply_markup: { inline_keyboard: [[{ text: "✅ Approve", callback_data: `approvePartner_${query.from.id}` }]] } }); await bot.sendMessage(query.message.chat.id, "✅ Submitted for admin approval."); return; }
if (data.startsWith('approvePartner_')) { const uid = data.split('_')[1]; await bot.sendMessage(uid, "✅ Approved for Partnership"); await bot.answerCallbackQuery(query.id, { text: "✅ Approved" }); return; }
if (data === 'menu_upgrade') { await bot.sendMessage(query.message.chat.id, "🚀 Upgrade\n\n2 TON = 2,000 PURE\n5 TON = 5,000 PURE", { reply_markup: { inline_keyboard: [[{ text: "2 TON", callback_data: "upgrade_2" }, { text: "5 TON", callback_data: "upgrade_5" }]] } }); return; }
if (data === 'upgrade_2') { await bot.sendMessage(query.message.chat.id, "Pay 2 TON to this wallet:\n\nUQCiaxkBjc3BYLxcw4Zf63CmEx0SI7jfA8bkS29dSrvhig0V\n\nAfter payment, tap I Paid.", { reply_markup: { inline_keyboard: [[{ text: "✅ I Paid", callback_data: "upgrade_paid_2" }]] } }); return; }
if (data === 'upgrade_5') { await bot.sendMessage(query.message.chat.id, "Pay 5 TON to this wallet:\n\nUQCiaxkBjc3BYLxcw4Zf63CmEx0SI7jfA8bkS29dSrvhig0V\n\nAfter payment, tap I Paid.", { reply_markup: { inline_keyboard: [[{ text: "✅ I Paid", callback_data: "upgrade_paid_5" }]] } }); return; }
if (data === 'upgrade_paid_2' || data === 'upgrade_paid_5') {
  const ton = data === 'upgrade_paid_2' ? 2 : 5;
  const pure = data === 'upgrade_paid_2' ? 2000 : 5000;
  await bot.sendMessage(ADMIN_ID, "🔔 UPGRADE PAYMENT APPROVAL\n\nUser ID: " + query.from.id + "\nPlan: " + ton + " TON = " + pure + " PURE", {
    reply_markup: { inline_keyboard: [
      [{ text: "✅ Approve", callback_data: "approveUpgrade_" + ton + "_" + query.from.id }],
      [{ text: "❌ Reject", callback_data: "rejectUpgrade_" + query.from.id }],
      [{ text: "📞 Contact User", url: "tg://user?id=" + query.from.id }]
    ] }
  });
  await bot.sendMessage(query.message.chat.id, "⏳ Submitted to admin approval. Wait for approval.");
  return;
}
if (data === "sup_pay") { await bot.sendMessage(query.message.chat.id, "💰 How to Pay?\n\nPay 10 TON to:\nUQCiaxkBjc3BYLxcw4Zf63CmEx0SI7jfA8bkS29dSrvhig0V\n\nAfter payment, send your Transaction Hash here."); await bot.answerCallbackQuery(query.id); return; }
if (data === "sup_host") { await bot.sendMessage(query.message.chat.id, "🚀 How to Host My Bot?\n\n1. Send /hosting\n2. Send your Bot Token from @BotFather\n3. Select 1 Year Plan\n4. Pay and send Hash"); await bot.answerCallbackQuery(query.id); return; }
if (data === "sup_down") { await bot.sendMessage(query.message.chat.id, "🔧 My Bot is Not Working\n\n1. Token correct-a?\n2. Payment approved-a?\n3. Wait 2 mins and try /hosting again"); await bot.answerCallbackQuery(query.id); return; }
if (data === "sup_expire") { await bot.sendMessage(query.message.chat.id, "⏰ When My Hosting Expires?\n\nYour hosting is valid for 1 Year from payment date.\nSend /mybots to check expiry date."); await bot.answerCallbackQuery(query.id); return; }
if (data === "sup_plan") { await bot.sendMessage(query.message.chat.id, "📦 What is 1 Year Plan?\n\n1 Year Plan = 10 TON\n- 24/7 Hosting\n- Auto Restart\n- Fast Server\n- Full Support"); await bot.answerCallbackQuery(query.id); return; }
if (data === "pre_join") { await bot.sendMessage(query.message.chat.id, "🔥 How to Join Presale?\n\n1. Open Presale\n2. Enter amount start min $10\n3. Confirm transaction\n\n✅ Your PURE will be reserved!"); await bot.answerCallbackQuery(query.id); return; }
if (data === "pre_min") { await bot.sendMessage(query.message.chat.id, "💰 Minimum Amount?\n\nCheck the Presale page for the minimum amount."); await bot.answerCallbackQuery(query.id); return; }
if (data === "pre_price") { await bot.sendMessage(query.message.chat.id, "📈 Presale Price?\n\n1 PURE = 0.01 USDT\n🚀 Launch Price: 1 PURE = 0.05 USDT"); await bot.answerCallbackQuery(query.id); return; }
if (data === "pre_network") { await bot.sendMessage(query.message.chat.id, "📢 Announcement Soon\n\n🌐 PURE Network - Add to EVM Wallet?\n\nChain ID: Announcement Soon\nRPC URL: Announcement Soon\nSymbol: PURE\nExplorer URL: Announcement Soon"); await bot.answerCallbackQuery(query.id); return; }
if (data === "pre_exchange") { await bot.sendMessage(query.message.chat.id, "🔄 Claimed PURE Exchange?\n\n100% Exchange Offer\nOld PURE ➔ Native PURE\n\n🔄 DEX: Trade Native PURE - Coming Soon\n🚀 Launchpad: Launch New Coins - Coming Soon\n\nExchange details will be announced soon."); await bot.answerCallbackQuery(query.id); return; }
if (data === "claim_pure") {
  let user = await getUser(query.from.id);
  let now = Date.now();
  if (user.lastMine && now - user.lastMine < 14400000) {
    await bot.sendMessage(query.message.chat.id, "Wait 4 hours to mine again!");
  } else {
    user.lastMine = now; user.balance += 50; user.mined += 50;
    await user.save();
    await bot.sendMessage(query.message.chat.id, "⛏️ Mined 50 PURE! Balance: " + user.balance);
  }
  await bot.answerCallbackQuery(query.id);
  return;
}
  if (data === "type_website" || data === "type_bot") {
  uptimerWaiting[query.message.chat.id] = data;
  await bot.sendMessage(query.message.chat.id, "Please send your URL");
  await bot.answerCallbackQuery(query.id);
  return;
  }
  if (data.startsWith("uptimerPlan_")) {
  let plan = data.split("_")[1];
  let url = uptimerPaymentWaiting[query.from.id];
  if (!url) return bot.answerCallbackQuery(query.id, { text: "URL not found, send URL again" });

  let plans = {
    "12": { amount: 10, days: 365, name: "1 Year" }
  };

  let p = plans[plan];
  uptimerPaymentWaiting[query.from.id] = { url: url, amount: p.amount, days: p.days, planName: p.name };
  uptimerWaitingTxn[query.from.id] = true;

  await bot.sendMessage(query.from.id,
    "💳 PAYMENT\n\n" +
    "URL: " + url + "\n" +
    "Plan: " + p.name + " - " + p.amount + " TON\n" +
    "Validity: " + p.days + " Days\n\n" +
    "Send " + p.amount + " TON to:\n" +
    "UQCiaxkBjc3BYLxcw4Zf63CmEx0SI7jfA8bkS29dSrvhig0V\n\n" +
    "After sending, send your TXN Hash here."
  );
  return bot.answerCallbackQuery(query.id);
  }
  if (data.startsWith("approveUp_") || data.startsWith("rejectUp_")) {
  const userId = data.split("_")[1];
  const isApprove = data.startsWith("approveUp_");
  const pdata = uptimerPaymentWaiting[userId];
  if (!pdata) return bot.answerCallbackQuery(query.id, { text: "Not found" });
  delete uptimerPaymentWaiting[userId];

  if (isApprove) {
    startMonitoring(userId, pdata.url);
    await bot.sendMessage(userId, "✅ Approved. Monitoring started for: " + pdata.url + "\nPlan: " + pdata.planName + "\nValidity: " + pdata.days + " Days");
    await bot.editMessageText("✅ Approved - " + pdata.url, { chat_id: query.message.chat.id, message_id: query.message.message_id });
  } else {
    await bot.sendMessage(userId, "❌ Payment rejected for: " + pdata.url + ". Contact Admin.");
    await bot.editMessageText("❌ Rejected - " + pdata.url, { chat_id: query.message.chat.id, message_id: query.message.message_id });
  }
  return bot.answerCallbackQuery(query.id);
  }
if (data.startsWith("approve_") || data.startsWith("reject_")) {
  try {
    let parts = data.split("_"); let action = parts[0]; let withdrawId = parts[1]; let userId = parts[2];
    let user = await getUser(userId); let w = (user.pendingWithdraws || []).find(x => x.id == withdrawId);
    if(!w || w.status !== 'PENDING'){ return bot.answerCallbackQuery(query.id, { text: "Already done!" }); }
    if(action === "approve"){
      if(w.amount > user.balance){ return bot.sendMessage(msg.chat.id, "Balance low! User balance: " + user.balance); }
      user.balance -= w.amount; w.status = 'PAID';
      if(user.WithdrawalHistory) { let h = user.WithdrawalHistory.find(x => x.status == 'PENDING' && x.amount == w.amount); if(h){ h.status = 'PAID'; h.wallet = w.wallet; h.txHash = w.txHash || ''; } }
      await user.save(); await bot.sendMessage(userId, `WITHDRAW APPROVED!\n${w.amount} PURE sent to ${w.wallet}\nNew Balance: ${user.balance}`); await bot.sendMessage(msg.chat.id, `Approved - ${w.amount} PURE to ${userId}\nWallet: ${w.wallet}\nNow send token manually, then send Tx Hash to user.`);
      try {
        const maskedWallet = w.wallet ? w.wallet.slice(0,4) + "..." + w.wallet.slice(-4) : "";
        const maskedUser = String(userId).slice(-4);
        await bot.sendMessage('@pureaiofficialchannel', 'Payout Done - User: ' + maskedUser + ' - Amount: ' + w.amount + ' PURE - Wallet: ' + maskedWallet + ' - Start Mining: @pureaitoken_bot #payout');

      } catch(e) { console.log("Channel Post Error", e.message); }
    } else {
      w.status = 'REJECTED';
      if(user.WithdrawalHistory) { let h = user.WithdrawalHistory.find(x => x.status === 'PENDING' && x.amount == w.amount); if(h) h.status = 'REJECTED'; }
      await user.save(); await bot.sendMessage(userId, `Withdraw Rejected - ${w.amount} PURE. Balance not cut, same balance remains.`); await bot.sendMessage(msg.chat.id, `Rejected - ${w.amount} PURE to ${userId}`);
    }
    bot.answerCallbackQuery(query.id, { text: "Done!" });
  } catch(e){ console.log("Approve Error", e.message); } return;
}
if (data === "change_wallet") { bot.sendMessage(msg.chat.id, "Send your new wallet address") }
if (data === "confirm_withdraw") { let u = await getUser(query.from.id); bot.sendMessage(msg.chat.id, "Pay 0.1 TON fee. Then send screenshot. Your PURE will be sent to " + u.wallet) }
})
bot.onText(/\/wallet/, (msg) => { bot.sendMessage(msg.chat.id, "Send your TON wallet address"); });
bot.onText(/^(UQ|EQ)[A-Za-z0-9-_]+$/, async (msg) => { let u = await getUser(msg.from.id); u.wallet = msg.text; u.stakingState = "none"; u.withdrawState = "none"; u.tempStakeAmount = 0; await u.save(); bot.sendMessage(msg.chat.id, "Wallet Saved Successfully"); });
bot.onText(/\/history/, async (msg) => {
let u = await getUser(msg.from.id);
if (!u.WithdrawalHistory || u.WithdrawalHistory.length === 0) { return bot.sendMessage(msg.chat.id, "No withdrawal history yet"); }
let txt = "Withdrawal History\n\n"; let list = u.WithdrawalHistory.slice(-5);
for (let i = 0; i < list.length; i++) { let h = list[i]; txt += (i + 1) + ". Amount: " + h.amount + " | Status: " + h.status + "\n"; }
bot.sendMessage(msg.chat.id, txt);
});
bot.on('polling_error', (e) => console.log(e));
app.get('/', (req, res) => res.send('PURE AI Bot Running - Permanent DB!'));
// --- PURE REMINDER - No install needed ---
let remindedUsers = new Map();

setInterval(async () => {
  try {
    let now = Date.now();
    let users = await User.find({
      lastMine: { $gt: 0, $lte: now - 14400000 }
    });

    for (let u of users) {
      if (remindedUsers.get(u.userId) === u.lastMine) continue;

      try {
        await bot.sendMessage(u.userId, "🎉 PURE Mining Reminder!\n\nYour mining is complete! Claim your PURE Coins and mine again! ⛏️\n\n🔥 Hosting Referral: 1 TON + 5000 PURE per Hosting!\nShare your Link & Earn!\n\n🚀 ICO Presale Live - Own Chain\n💰 Join & Earn Lifetime Revenue!\n💵 Start Price: $0.01\n🚀 Launch Price: $0.05\n✅ Minimum Investment: $10\n🌐 All EVM Wallets Supported - PURE", {
            reply_markup: {
              inline_keyboard: [
                [{ text: "⛏️ Claim PURE Coins Now", callback_data: "claim_pure", style: "success" }],
                [{ text: "💎 GRAM Staking - 40% APY", callback_data: "menu_gram_staking", style: "success" }],
                [{ text: "🔥 ICO Presale - Own Chain", callback_data: "menu_presale", style: "primary" }],
                [{ text: "🔄 Exchange Offer - Coming Soon", callback_data: "menu_exchange", style: "primary" }]
              ]
            }
          });
        remindedUsers.set(u.userId, u.lastMine);
      } catch(e) {}
    }
  } catch(e) {}
}, 60000);
// ===== HOSTING PART =====
let hostingWaiting = {}; // userId -> { stage: 'token' | 'hash' }

bot.onText(/\/hosting/i, (msg) => {
  hostingWaiting[msg.from.id] = { stage: 'token' };
  bot.sendMessage(msg.chat.id, "Welcome to Hosting!\n\nSend your Bot Token from @BotFather");
});

bot.on('message', async (msg) => {
  const text = msg.text || "";
  const userId = msg.from.id;
  if (global.partnerState && global.partnerState[userId] && global.partnerState[userId].step === 'txn') { global.partnerState[userId].txn = text; global.partnerState[userId].step = 'paid'; await bot.sendMessage(msg.chat.id, `TXN ID: ${text}`, { reply_markup: { inline_keyboard: [[{ text: "✅ I Paid", callback_data: "partner_paid" }]] } }); return; }
  if (global.presaleState && global.presaleState[userId] && global.presaleState[userId].step === 'amount') { const amount = parseFloat(text); if (!amount || amount <= 0) { await bot.sendMessage(msg.chat.id, "❌ Correct amount type pannunga. Example: 100"); return; } const pure = amount * 100; global.presaleState[userId] = { step: 'confirm', amount, pure }; await bot.sendMessage(msg.chat.id, `💰 ${amount} USDT\n🪙 You get: ${pure.toLocaleString()} PURE`, { reply_markup: { inline_keyboard: [[{ text: "✅ Confirm", callback_data: "presale_confirm" }]] } }); return; }
});

bot.on('message', async (msg) => {
  const text = (msg.text || "").trim();
  const userId = msg.from.id;
  const s = global.presaleState && global.presaleState[userId];
  if (!s || s.step !== 'txn') return;
  if (text.length < 20) { await bot.sendMessage(msg.chat.id, "❌ Please paste a valid TXN ID."); return; }
  if (!global.presaleTxns) global.presaleTxns = {};
  if (global.presaleTxns[text]) { await bot.sendMessage(msg.chat.id, "❌ This TXN ID is already submitted."); return; }
  global.presaleTxns[text] = userId;
  if (!global.presaleApps) global.presaleApps = {};
  global.presaleApps[userId] = { amount: s.amount, pure: s.pure, txn: text, status: 'Under Review' };
  const pu = await getUser(userId); pu.presaleAmount = s.amount; pu.presalePure = s.pure; pu.presaleTxn = text; pu.presaleStatus = 'Under Review'; await pu.save();
  delete global.presaleState[userId];
  await bot.sendMessage(msg.chat.id, `✅ Application Received\n\n💰 Amount: ${s.amount} USDT\n🪙 Allocation: ${s.pure.toLocaleString()} PURE\n📊 Status: Under Review`);
  await bot.sendMessage(ADMIN_ID, `🔔 PRESALE PAYMENT\n\nUser ID: ${userId}\nAmount: ${s.amount} USDT\nPURE: ${s.pure.toLocaleString()}\nTXN: ${text}`, { reply_markup: { inline_keyboard: [[{ text: "✅ Approve", callback_data: "approvePresale_" + userId }], [{ text: "❌ Reject", callback_data: "rejectPresale_" + userId }], [{ text: "📞 Contact User", url: "tg://user?id=" + userId }]] } });
});

// Token vaangura edam - Hosting la irukavangalukku mattum
bot.on('message', async (msg) => {
  const text = msg.text || "";
  const userId = msg.from.id;
  const state = hostingWaiting[userId];
  if (!state || state.stage !== 'token') return;
  if (!text.includes(":") || text.length <= 30) return;

  try {
    const check = await fetch(`https://api.telegram.org/bot${text}/getMe`);
    const result = await check.json();
    if (!result.ok) {
      return bot.sendMessage(msg.chat.id, "Invalid Token! Please send correct Bot Token.");
    }
  } catch (e) {
    return bot.sendMessage(msg.chat.id, "Token check failed! Please send again.");
  }

  hostingWaiting[userId] = { stage: 'plan', token: text };
  bot.sendMessage(msg.chat.id, "✅ Token Saved!\n\nSelect Hosting Plan:", {
    reply_markup: {
      inline_keyboard: [
        [{ text: "1 Year - 10 TON", callback_data: "hostingPlan_12" }]
      ]
    }
  });
});

// Hosting Plan click - Payment Address
bot.on('callback_query', async (query) => {
  if (query.data !== 'hostingPlan_12') return;
  const userId = query.from.id;
  hostingWaiting[userId] = { stage: 'hash', token: (hostingWaiting[userId] || {}).token };
  await bot.sendMessage(query.message.chat.id, "💰 Hosting - 1 Year Plan\n\nAmount: 10 TON\n\nSend payment to this address:\nUQCiaxkBjc3BYLxcw4Zf63CmEx0SI7jfA8bkS29dSrvhig0V\n\nAfter payment, send your Transaction Hash here.", {
    reply_markup: {
      inline_keyboard: [[{ text: "Pay 10 TON", url: "ton://transfer/UQCiaxkBjc3BYLxcw4Zf63CmEx0SI7jfA8bkS29dSrvhig0V?amount=10000000000" }]]
    }
  });
  await bot.answerCallbackQuery(query.id);
});

// Hash vaangura edam - Hosting la Hash wait pannavangalukku mattum
bot.on('message', async (msg) => {
  const text = msg.text || "";
  const userId = msg.from.id;
  const state = hostingWaiting[userId];
  if (!state || state.stage !== 'hash') return;
  if (text.length <= 20 || text.includes(":") || text.startsWith("/")) return;

  hostingWaiting[userId] = { stage: 'done', hash: text, token: state.token };
  bot.sendMessage(msg.chat.id, "⏳ Payment proof received! Please wait for admin approval.");
  bot.sendMessage(ADMIN_ID, "🔔 New Hosting Payment!\n\nUser: " + userId + "\nHash: " + text, {
    reply_markup: {
      inline_keyboard: [
        [{ text: "✅ Approve", callback_data: "approveHosting_" + userId }],
        [{ text: "❌ Reject", callback_data: "rejectHosting_" + userId }]
      ]
    }
  });
});

// Approve / Reject - Hosting
bot.on('callback_query', async (query) => {
  const data = query.data || "";
  if (!data.startsWith("approveHosting_") && !data.startsWith("rejectHosting_")) return;
  const uid = data.split("_")[1];
  const isApprove = data.startsWith("approveHosting_");
  if (isApprove) {
    hostingWaiting[uid] = { stage: 'approved' };
    await bot.sendMessage(uid, "✅ Hosting Payment Approved! Your bot hosting started for 1 Year.");
    await bot.sendMessage(query.message.chat.id, "✅ Approved Hosting for " + uid);
    // === HOSTING REFERRAL: 1 TON + 5000 PURE ===
try {
  let buyer = await getUser(uid);
  if (buyer && buyer.referredBy && String(buyer.referredBy) !== String(uid)) {
    let referrer = await getUser(buyer.referredBy);
    if (referrer) {
      referrer.balance += 5000;
      referrer.mined += 5000;
      await referrer.save();
      await bot.sendMessage(referrer.userId, "🎉 Hosting Referral!\n\nSomeone bought Hosting via your link!\n+5000 PURE added!\n+1 TON will be sent to you soon!");
      await bot.sendMessage(ADMIN_ID, "⚠️ Pay Hosting Referral:\nPay 1 TON to User ID: " + referrer.userId + "\nWallet: " + (referrer.wallet || "No Wallet") + "\n5000 PURE already added.");
    }
  }
} catch(e) { console.log("Referral Error", e); }
// === END ===
  } else {
    hostingWaiting[uid] = { stage: 'rejected' };
    await bot.sendMessage(uid, "❌ Hosting Payment Rejected. Contact Admin.");
    await bot.sendMessage(query.message.chat.id, "❌ Rejected Hosting for " + uid);
  }
  await bot.answerCallbackQuery(query.id);
});

// ===== SUPPORT - 5 QUESTIONS =====
bot.onText(/\/support/, (msg) => {
  bot.sendMessage(msg.chat.id, "👋 Select your doubt:", {
    reply_markup: {
      inline_keyboard: [
        [{ text: "💳 How to Pay?", callback_data: "sup_pay", style: "success" }, { text: "🔥 How to Join Presale?", callback_data: "pre_join", style: "primary" }],
        [{ text: "⏳ My Payment Pending?", callback_data: "sup_pending", style: "success" }, { text: "💰 Minimum Amount?", callback_data: "pre_min", style: "primary" }],
        [{ text: "🖥 Server / Hosting Doubt?", callback_data: "sup_hosting", style: "success" }, { text: "📈 Presale Price?", callback_data: "pre_price", style: "primary" }],
        [{ text: "📞 Contact Support", callback_data: "sup_contact", style: "success" }, { text: "🌐 PURE Network - Add to EVM Wallet?", callback_data: "pre_network", style: "primary" }],
        [{ text: "❓ Other Doubt?", callback_data: "sup_other", style: "success" }, { text: "🔄 Claimed PURE Exchange?", callback_data: "pre_exchange", style: "primary" }]
     ]
    }
  });
});

app.listen(process.env.PORT || 10000, () => console.log("Server running"));
