const CHANNELS = {
  community: "@Moneyairdropcommunity",
  collection: "@Grampayoutt"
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
    if (url.pathname === "/get-balance") return handleGetBalance(request, env);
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

async function handleJoin(request, env) {
  try {
    const body = await request.json();
    const user = userFrom(body.initData);
    if (!user.id) return Response.json({ ok: false });

    const channel = CHANNELS[body.task];
    if (!channel) return Response.json({ ok: false });

    const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getChatMember?chat_id=${channel}&user_id=${user.id}`);
    const data = await res.json();
    const status = data.result?.status;
    const isMember = ["member", "administrator", "creator"].includes(status);

    return Response.json({ ok: isMember });
  } catch (e) {
    return Response.json({ ok: false });
  }
}

async function handleReferral(request, env) {
  try {
    if (request.method === "GET") {
      const url = new URL(request.url);
      const id = url.searchParams.get("id");
      if (!id) return Response.json({ ok: false });
      const data = await read(env, `ref:${id}`) || { friends: [] };
      return Response.json({ ok: true, friends: data.friends || [] });
    }

    const body = await request.json();
    const user = userFrom(body.initData);
    if (!user.id) return Response.json({ ok: false });

    if (body.action === "join") {
      const inviter = body.inviter;
      if (!inviter || inviter === String(user.id)) return Response.json({ ok: false });

      await write(env, `invitedBy:${user.id}`, { inviter });

      const key = `ref:${inviter}`;
      const data = await read(env, key) || { friends: [] };
      if (!data.friends.find(f => f.id === String(user.id))) {
        data.friends.push({
          id: String(user.id),
          name: user.first_name || "Miner",
          photo: user.photo_url || "",
          qualified: false,
          paid: false,
          walletConnected: false,
          joinedCommunity: false,
          joinedCollection: false
        });
        await write(env, key, data);
      }
      return Response.json({ ok: true });
    }

    if (body.action === "qualify") {
      const invitedBy = await read(env, `invitedBy:${user.id}`);
      if (!invitedBy || !invitedBy.inviter) return Response.json({ ok: true });

      const inviterId = invitedBy.inviter;
      const key = `ref:${inviterId}`;
      const data = await read(env, key) || { friends: [] };

      const friend = data.friends.find(f => f.id === String(user.id));
      if (!friend || friend.qualified) return Response.json({ ok: true });

      let joinedCommunity = false;
      let joinedCollection = false;

      try {
        const res1 = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getChatMember?chat_id=${CHANNELS.community}&user_id=${user.id}`);
        const d1 = await res1.json();
        joinedCommunity = ["member", "administrator", "creator"].includes(d1.result?.status);
      } catch (e) {}

      try {
        const res2 = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getChatMember?chat_id=${CHANNELS.collection}&user_id=${user.id}`);
        const d2 = await res2.json();
        joinedCollection = ["member", "administrator", "creator"].includes(d2.result?.status);
      } catch (e) {}

      friend.walletConnected = true;
      friend.joinedCommunity = joinedCommunity;
      friend.joinedCollection = joinedCollection;

      if (friend.walletConnected && friend.joinedCommunity && friend.joinedCollection) {
        friend.qualified = true;
      }

      await write(env, key, data);
      return Response.json({ ok: true });
    }

    if (body.action === "claim") {
      const key = `ref:${user.id}`;
      const data = await read(env, key) || { friends: [] };
      const toPay = data.friends.filter(f => f.qualified && !f.paid);
      for (const f of toPay) f.paid = true;
      if (toPay.length) await write(env, key, data);
      return Response.json({ ok: true, paid: toPay.length, friends: data.friends });
    }

    return Response.json({ ok: false });
  } catch (e) {
    return Response.json({ ok: false });
  }
}

async function handleWithdraw(request, env) {
  try {
    const body = await request.json();
    const user = userFrom(body.initData);
    if (!user.id) return Response.json({ ok: false, error: "Invalid user" });

    const amount = Number(body.amount);
    if (!amount || amount < 0.03) return Response.json({ ok: false, error: "Minimum 0.03 GRAM" });

    const key = `withdraw:${user.id}`;
    const items = await read(env, key) || [];
    items.push({
      net: amount,
      status: "pending",
      wallet: body.wallet || "",
      time: Date.now()
    });
    await write(env, key, items);

    await sendTelegram(env, ADMIN_ID, `New GRAM withdrawal request\nUser: ${user.first_name} (${user.id})\nAmount: ${amount} GRAM\nWallet: ${body.wallet || "none"}`);

    return Response.json({ ok: true, items });
  } catch (e) {
    return Response.json({ ok: false });
  }
}

async function handleMarkPaid(request, env) {
  try {
    const body = await request.json();
    if (String(body.adminId) !== ADMIN_ID) return Response.json({ ok: false });

    const key = `withdraw:${body.userId}`;
    const items = await read(env, key) || [];
    const item = items.find(i => i.time === body.time);
    if (item) item.status = "paid";
    await write(env, key, items);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ ok: false });
  }
}

async function handleAdmin(request, env) {
  try {
    const url = new URL(request.url);
    if (url.searchParams.get("id") !== ADMIN_ID) return new Response("Unauthorized", { status: 403 });

    const list = await env.REFERRALS.list({ prefix: "withdraw:" });
    let html = `<h1>GRAM Withdrawals</h1><table border="1" cellpadding="8"><tr><th>User</th><th>Amount</th><th>Status</th><th>Time</th><th>Action</th></tr>`;

    for (const key of list.keys) {
      const items = await read(env, key.name) || [];
      const userId = key.name.replace("withdraw:", "");
      for (const item of items) {
        html += `<tr>
          <td>${userId}</td>
          <td>${item.net}</td>
          <td>${item.status}</td>
          <td>${new Date(item.time).toLocaleString()}</td>
          <td>${item.status === "pending" ? `<button onclick="mark('${userId}',${item.time})">Mark Paid</button>` : "—"}</td>
        </tr>`;
      }
    }
    html += `</table><script>
      function mark(userId, time) {
        fetch("/admin-mark-paid", {
          method: "POST",
          headers: {"Content-Type":"application/json"},
          body: JSON.stringify({adminId:"${ADMIN_ID}", userId, time})
        }).then(() => location.reload());
      }
    </script>`;
    return new Response(html, { headers: { "Content-Type": "text/html" } });
  } catch (e) {
    return new Response("Error", { status: 500 });
  }
}

async function handleSaveBalance(request, env) {
  try {
    const body = await request.json();
    const user = userFrom(body.initData);
    if (!user.id) return Response.json({ ok: false });

    const key = `balance:${user.id}`;
    const data = {
      id: String(user.id),
      name: user.first_name || "Miner",
      photo: user.photo_url || "",
      balance: Number(body.balance) || 0
    };
    await write(env, key, data);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ ok: false });
  }
}

async function handleGetBalance(request, env) {
  try {
    const url = new URL(request.url);
    const userId = url.searchParams.get("id");
    if (!userId) return Response.json({ ok: false });

    const data = await read(env, `balance:${userId}`);
    return Response.json({
      ok: true,
      balance: data ? data.balance : 0
    });
  } catch (e) {
    return Response.json({ ok: false, balance: 0 });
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

    const list = await env.REFERRALS.list({ prefix: "balance:", limit: 5000 });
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
