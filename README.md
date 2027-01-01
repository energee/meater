# The official unofficial MEATER dashboard

[Open the dashboard](https://energ.ee/meater/) to keep an eye on dinner from your laptop. You can see the temperature inside your food and the heat around it. Your browser connects to your probe or its case over Web Bluetooth and saves your cooks locally. You don’t need an account or a server.

Just curious? Choose **View sample cook** to try the charts, doneness presets, and rest timer with a sample ribeye.

Want to ask an AI how your cook is going? [Connect a local MCP client or browser agent](#follow-live-temperatures-with-ai).

![Sample ribeye cook showing probe and ambient temperatures, temperature history, and estimated finish time](docs/dashboard.png)

## Connect a probe

1. Open the dashboard in Chrome or Edge on macOS or Windows, or Chrome on Android. Safari and iOS don’t support Web Bluetooth.
2. Take the probe out of its charger and close the MEATER app on your phone.
3. Click **Connect probe** and select your device:
   - **MEATER or MEATER+:** Choose `MEATER` or `MEATER+`.
   - **MEATER Pro:** Keep the case nearby. Choose `MEATER+` or lowercase `meater2` (the case), not `MEATER2` (the probe).

Next time, **Reconnect** tries your last probe without opening the Bluetooth list. If you’d rather pick a device yourself, use **Connect probe**. If you’re stuck on **Waiting for probe** even though it’s right next to you, click **Scan for probes** and pick it again.

## Plan your cook

Choose **Plan cook** to set an alert. The dashboard remembers your last cut and doneness, so if you like your steak medium rare, you won’t have to pick it every time. Open **Rest** to adjust the size of the cut or set your own rest time. To change your target mid-cook, click it under the probe temperature.

Wondering when to take dinner off the heat? Open **Timing details** to see how long it’s been cooking and your estimated pull time. If you’re watching from across the kitchen, **Focus mode** hides the chart and makes the numbers bigger.

Keep the tab visible for alerts. If your browser supports it, the dashboard also asks it to keep your screen awake.

To switch back to the MEATER app, open the probe’s **…** menu and choose **Release to phone**.

Use the estimates to plan dinner, not to decide whether it’s safe to eat. Check [safe internal temperatures and rest times](https://www.foodsafety.gov/food-safety-charts/safe-minimum-internal-temperatures) before serving.

## Monitor multiple probes

Cooking two steaks to different temperatures? Choose **Add probe** to pair the second one. Click the pencil beside each name and give it a label you’ll recognize, like “Left steak” and “Right steak.”

Each probe has its own plan, alerts, rest timer, and connection. You can release one to your phone without interrupting the others. Your browser saves each cook separately.

To compare the steaks side by side, select both probes in **Temperature history**. Switch from **Probe** to **Ambient** to see whether one side of the grill is hotter.

## Follow live temperatures with AI

**Do you need the local MCP server?** No, if your AI agent can use the Chrome tab connected to your probe. If your AI client supports MCP but can’t access that tab, use the [local MCP setup](#local-mcp-clients) instead.

### Enable WebMCP in Chrome

If WebMCP isn’t already available, follow [Chrome’s setup instructions](https://developer.chrome.com/docs/ai/webmcp). Do this before you start cooking, since relaunching Chrome disconnects the probe.

1. Paste `chrome://flags/#enable-webmcp-testing` into Chrome’s address bar and press Enter.
2. Set **WebMCP for testing** to **Enabled**, then click **Relaunch**.
3. Open [the dashboard](https://energ.ee/meater/), connect your probe and wait for a live reading. Leave **Settings → Share with AI (MCP)** off. That switch is only for the local server.
4. Give your WebMCP-compatible agent access to **the tab where you see the temperatures**. Ask it, “Use WebMCP to tell me the probe and ambient temperatures.”

If the agent reports “No active probe,” check that it’s using the connected tab. Opening the same URL in a new tab lets it find the [agent guide](https://energ.ee/meater/llms.txt) and [list of capabilities](https://energ.ee/meater/ai.json), but not your cook.

If your browser supports [WebMCP](https://developer.chrome.com/docs/ai/webmcp/imperative-api), your agent gets four read-only tools: `get_temperatures`, `get_cook_status`, `wait_for_temperature` and `get_temperature_history`. They work only with active probes in that tab, not saved cooks.

If your agent can read the page but doesn’t support WebMCP, it can still see the temperatures, trends and finish estimates in the connected tab.

### Local MCP clients

Use this option if your AI client supports the **Model Context Protocol (MCP)** but can’t access your Chrome tab. Chrome keeps the Bluetooth connection. The client starts a read-only server on your computer using **stdio**. There’s no public MCP URL to paste into a remote client.

Install Node.js 24 on the same computer as Chrome. From the repository root, install the server dependencies:

```sh
npm ci --prefix mcp
```

Add this entry to your MCP client's configuration, replacing the path with the absolute path on your computer:

```json
{
  "mcpServers": {
    "meater": {
      "command": "node",
      "args": ["/absolute/path/to/meater/mcp/server.js"]
    }
  }
}
```

1. Start the MCP client. Run only one MEATER server at a time.
2. Connect your probe in the dashboard. Open **Settings → Share with AI (MCP)** and allow local network access if Chrome asks. Look for **MCP on**.
3. Ask “How has the smoker temperature changed over the last hour?” or “When will the roast be ready, including the rest?”

#### Local MCP tools

| Tool | What it does |
| --- | --- |
| `get_temperatures` | Lists shared probes, IDs and connection status. Live probes include internal and ambient temperatures, target and sample time. Defaults to °F; pass `unit: "C"` for Celsius. |
| `get_temperature_history` | Takes a `probeId` from `get_temperatures`. Returns the latest 60 samples, oldest first. Set `limit` to 1–300 and pass `nextBefore` as `before` to go further back. Times are Unix milliseconds. |
| `get_cook_status` | Shows each live probe’s cook stage, elapsed time, temperature changes per minute and estimated finish time, including any planned rest. If the dashboard can’t estimate a finish yet, you’ll get `null`. |
| `wait_for_temperature` | Takes a `probeId` from `get_temperatures`. Omit `threshold` for the next sample, or set one to check the current reading and wait if needed. Defaults to `internal` and `at_least`. |

You can also ask, “Tell me when the smoker drops to 225°F or lower.” Your client would use `field: "ambient"`, `direction: "at_most"` and `threshold: 225`. Only `reason: "threshold_met"` means the temperature reached that threshold.

Each `wait_for_temperature` call waits 30 seconds by default, or up to 45 seconds. Your client needs to keep calling the tool to follow a longer cook. For alerts you don’t want to miss, keep the dashboard open and set an alert there too.

#### Troubleshooting

- **`sharing: false`**: Start your MCP client first, then turn on sharing in the Chrome tab showing your temperatures. If you reload the page or restart the server, turn sharing back on.
- **`sharing: true` but no probes**: Check which tab you’re sharing. You want the one showing live temperatures, not a sample or saved cook.
- **“Couldn’t connect”**: Only one tab can share at a time. If you tried the local dashboard first, turn sharing off there before switching to `energ.ee`. Check that your client started the server and that Chrome allows local network access for the site.

#### Privacy

Sharing is off by default. When you turn it on, your AI client can ask the tab for the whole history of each active cook, including readings from before you turned sharing on. Your client may send that history, probe names, cuts, targets and estimates to its provider. Saved and sample cooks stay private.

The server listens only on `127.0.0.1:38473` and accepts one tab from `https://energ.ee` or a local dashboard on port 5173 or 4173. It keeps the latest readings in memory and asks the tab for history and estimates only when needed. Switch sharing off or close the tab to stop new requests and clear the server’s readings.

## Run locally

With Node.js 24 and npm installed, run from the repository root:

```sh
cd web
npm ci
npm run dev
```

Open the local `/meater/` URL printed by Vite.

I’m not affiliated with MEATER. This is an independent project.

## License

[MIT License](LICENSE) © 2026 Ted Slesinski.
