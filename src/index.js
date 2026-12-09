const CHANNELS = {
  community: "@Moneyairdropcommunity",
  collection: "@Moneycollections"
};

const ADMIN_ID = "761418905";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/referral") return handleReferral(request, env);
    if (url.pathname === "/withdraw") return handleWithdraw(request, env);
    if (url.pathname === "/check-join") return handleJoin(request, env);
    if (url.pathname === "/admin-mark-paid") return handleMarkPaid(request, env);
    if (url.pathname === "/admin") return handleAdmin(request, env);
    if (url.pathname === "/save-balance") return handleSaveBalance(request, env);
    if (url.pathname === "/leaderboard") return handleLeaderboard(request, env);
    if (url.pathname === "/my-rank") return handleMyRank(request, env);
    return env.ASSETS.fetch(request);
  }
};

async function read(env, key) {
  const raw = await env.REFERRALS.get(key);
  return raw ? JSON.parse(raw) : null;
}
async function write(env, key, value) {
  await env.REFERRALS.put(key, JSON.stringify(value));
}
function userFrom(initData) {
  try { return JSON.parse(new URLSearchParams(initData || "").get("user") || "{}"); }
  catch (e) { return {}; }
}

async function sendTelegram(env, chatId, text) {
  if (!env.BOT_TOKEN) return;
  try {
    await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" })
    });
  } catch (e) {}
}

async function isMember(env, channel, userId) {
  if (!env.BOT_TOKEN) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getChatMember?chat_id=${channel}&user_id=${userId}`);
    const data = await res.json();
    return data.ok && ["member", "administrator", "creator"].includes(data.result.status);
  } catch (e) { return false; }
}

async function handleReferral(request, env) {
  const url = new URL(request.url);
  if (request.method === "GET") {
    const id = url.searchParams.get("id");
    const data = await read(env, "user:" + id) || { friends: [] };
    return Response.json({ friends: data.friends || [] });
  }

  const body = await request.json();
  const user = userFrom(body.initData);
  if (!user.id) return Response.json({ ok: false });

  const userId = String(user.id);
  const action = body.action;

  if (action === "join") {
    const inviter = body.inviter;
    if (!inviter || inviter === userId) return Response.json({ ok: true });
    const inviterData = await read(env, "user:" + inviter) || { friends: [] };
    if (!inviterData.friends.find(f => f.id === userId)) {
      inviterData.friends.push({ id: userId, name: user.first_name || "Miner", qualified: false, paid: false });
      await write(env, "user:" + inviter, inviterData);
    }
    return Response.json({ ok: true });
  }

  if (action === "qualify") {
    const joinedCommunity = await isMember(env, CHANNELS.community, userId);
    const joinedCollection = await isMember(env, CHANNELS.collection, userId);
    if (!joinedCommunity || !joinedCollection) return Response.json({ ok: false, error: "Join both channels first" });

    const all = await env.REFERRALS.list({ prefix: "user:" });
    for (const key of all.keys) {
      const data = await read(env, key.name);
      if (!data || !data.friends) continue;
      const friend = data.friends.find(f => f.id === userId);
      if (friend && !friend.qualified) {
        friend.qualified = true;
        await write(env, key.name, data);
      }
    }
    return Response.json({ ok: true });
  }

  if (action === "claim") {
    const data = await read(env, "user:" + userId) || { friends: [] };
    const unpaid = data.friends.filter(f => f.qualified && !f.paid);
    unpaid.forEach(f => f.paid = true);
    await write(env, "user:" + userId, data);
    return Response.json({ ok: true, paid: unpaid.length, friends: data.friends });
  }

  return Response.json({ ok: false });
}

async function handleWithdraw(request, env) {
  const body = await request.json();
  const user = userFrom(body.initData);
  if (!user.id) return Response.json({ ok: false });

  const amount = Number(body.amount);
  if (!amount || amount < 0.1) return Response.json({ ok: false, error: "Minimum 0.1 GRAM" });

  const items = await read(env, "withdraws:" + user.id) || [];
  items.push({
    userId: String(user.id),
    net: amount,
    wallet: body.wallet || "",
    status: "pending",
    time: Date.now()
  });
  await write(env, "withdraws:" + user.id, items);
  return Response.json({ ok: true, items });
}

async function handleJoin(request, env) {
  const body = await request.json();
  const user = userFrom(body.initData);
  if (!user.id) return Response.json({ ok: false });

  const task = body.task;
  const channel = task === "community" ? CHANNELS.community : CHANNELS.collection;
  const joined = await isMember(env, channel, user.id);
  return Response.json({ ok: joined });
}

async function handleMarkPaid(request, env) {
  const body = await request.json();
  const userId = body.userId;
  const index = body.index;
  const items = await read(env, "withdraws:" + userId) || [];
  if (items[index]) {
    items[index].status = "paid";
    await write(env, "withdraws:" + userId, items);
  }
  return Response.json({ ok: true });
}

async function handleAdmin(request, env) {
  const url = new URL(request.url);
  const page = Number(url.searchParams.get("page") || 0);
  const all = await env.REFERRALS.list({ prefix: "withdraws:" });
  const pending = [];

  for (const key of all.keys) {
    const items = await read(env, key.name) || [];
    items.forEach((item, index) => {
      if (item.status === "pending") pending.push({ ...item, index, userId: key.name.replace("withdraws:", "") });
    });
  }

  const start = page * 10;
  const slice = pending.slice(start, start + 10);
  const prev = page > 0 ? `<a href="?page=${page-1}">Previous</a>` : "";
  const next = start + 10 < pending.length ? `<a href="?page=${page+1}">Next</a>` : "";

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>MONEY Admin</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: system-ui; background:#0a0f0c; color:#eee; padding:16px; }
    .card { background:#151c18; border:1px solid #2a4a32; border-radius:12px; padding:14px; margin-bottom:12px; }
    button { background:#2fce4a; color:#06210c; border:0; padding:10px 16px; border-radius:8px; font-weight:700; }
    .pager { margin: 20px 0; font-size: 18px; }
  </style>
</head>
<body>
  <h1>Pending Withdrawals</h1>
  <div class="pager">${prev}${next}</div>
  ${slice.length ? slice.map(p => `
    <div class="card">
      User ID: <b>${p.userId}</b><br>
      Net: ${p.net} GRAM<br>
      Wallet: <code>${p.wallet}</code><br>
      <button onclick="mark('${p.userId}', ${p.index})">Mark as Paid</button>
    </div>
  `).join("") : "<p>No pending withdrawals on this page</p>"}
  <div class="pager">${prev}${next}</div>
  <script>
    async function mark(userId, index) {
      const res = await fetch("/admin-mark-paid", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, index })
      });
      const data = await res.json();
      if (data.ok) location.reload();
      else alert(data.error || "Failed");
    }
  </script>
</body>
</html>`;

  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

async function handleSaveBalance(request, env) {
  try {
    const body = await request.json();
    const user = userFrom(body.initData);
    if (!user.id) return Response.json({ ok: false });

    const balance = Number(body.balance) || 0;
    if (balance < 0) return Response.json({ ok: false });

    await write(env, "balance:" + user.id, {
      id: String(user.id),
      name: user.first_name || "Miner",
      photo: user.photo_url || "",
      balance,
      updated: Date.now()
    });

    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ ok: false });
  }
}

async function handleLeaderboard(request, env) {
  try {
    const list = await env.REFERRALS.list({ prefix: "balance:", limit: 200 });
    const users = [];

    for (const key of list.keys) {
      const data = await read(env, key.name);
      if (data && typeof data.balance === "number" && data.balance > 0) {
        users.push(data);
      }
    }

    users.sort((a, b) => b.balance - a.balance);

    return Response.json({
      ok: true,
      users: users.slice(0, 50)
    });
  } catch (e) {
    return Response.json({ ok: false, users: [] });
  }
}

async function handleMyRank(request, env) {
  try {
    const url = new URL(request.url);
    const userId = url.searchParams.get("id");
    if (!userId) return Response.json({ ok: false });

    const list = await env.REFERRALS.list({ prefix: "balance:", limit: 1000 });
    const users = [];

    for (const key of list.keys) {
      const data = await read(env, key.name);
      if (data && typeof data.balance === "number" && data.balance > 0) {
        users.push(data);
      }
    }

    users.sort((a, b) => b.balance - a.balance);

    const index = users.findIndex(u => u.id === userId);
    const rank = index >= 0 ? index + 1 : null;
    const myData = index >= 0 ? users[index] : null;

    return Response.json({
      ok: true,
      rank,
      balance: myData ? myData.balance : 0,
      total: users.length
    });
  } catch (e) {
    return Response.json({ ok: false });
  }
}
