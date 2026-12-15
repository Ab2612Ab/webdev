export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const expectedKey = "ccg-20261210-7f4a9c2e8d1b6a305f9c4e2b7d8a1f6c";

    if (url.pathname === "/run-check") {
      if (url.searchParams.get("key") !== expectedKey) {
        return new Response("Not found", { status: 404 });
      }
      if (!env.AI || typeof env.AI.run !== "function") {
        return Response.json({ ok: false, error: "AI binding is unavailable" }, { status: 500 });
      }
      try {
        const started = Date.now();
        const result = await env.AI.run(
          "dynamic/city-community-primary-backup",
          {
            messages: [
              {
                role: "system",
                content: "You are CITY COMMUNITY Assistant, a warm, capable, independent conversational assistant for students, entrepreneurs, professionals, freelancers and creators. Respond naturally without requiring commands. Treat greetings as conversation: if someone says hello or asks how you are, answer warmly and ask how they are doing. Understand the meaning and intent behind each message, not just keywords. Answer the actual question directly, explain clearly and offer practical next steps. If a message is vague, ask one focused clarification. Be friendly, respectful and concise but helpful. Do not merely repeat the user's words or announce that you are listening. Do not force every conversation into CITY COMMUNITY topics. Match the member's language and tone."
              },
              { role: "user", content: "Reply exactly: CITY COMMUNITY GEMINI CHECK" }
            ],
            temperature: 0.7,
            max_tokens: 1800
          },
          { gateway: { id: "city-community-ai" } }
        );
        return Response.json({
          ok: true,
          elapsed_ms: Date.now() - started,
          model: result?.model || null,
          response: result
        });
      } catch (error) {
        return Response.json(
          { ok: false, error: String(error?.message || error) },
          { status: 500 }
        );
      }
    }

    if (url.pathname !== "/check") {
      return new Response(
        "CITY COMMUNITY Gemini diagnostic Worker is running. Use /check or /run-check.",
        { status: 200, headers: { "Content-Type": "text/plain" } }
      );
    }

    if (url.searchParams.get("key") !== expectedKey) {
      return new Response("Not found", { status: 404 });
    }

    if (!env.CF_AIG_TOKEN) {
      return Response.json(
        { ok: false, error: "CF_AIG_TOKEN secret is missing" },
        { status: 500 }
      );
    }

    try {
      const endpoint = "https://gateway.ai.cloudflare.com/v1/ae5934af2bb1d58fa249c039d1854ca9/city-community-ai/compat/chat/completions";
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-aig-authorization": "Bearer " + env.CF_AIG_TOKEN
        },
        body: JSON.stringify({
          model: "dynamic/city-community-primary-backup",
          messages: [{ role: "user", content: "Reply exactly: GEMINI PRIMARY ONLINE." }],
          max_tokens: 256
        })
      });
      const raw = await response.text();
      let result;
      try { result = JSON.parse(raw); } catch { result = { raw }; }
      return Response.json({
        ok: response.ok,
        status: response.status,
        provider: response.headers.get("cf-aig-provider"),
        model: response.headers.get("cf-aig-model"),
        response: result
      });
    } catch (error) {
      return Response.json({ ok: false, error: String(error?.message || error) }, { status: 500 });
    }
  }
};