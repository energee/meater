# The official unofficial MEATER dashboard

[Open the dashboard](https://energ.ee/meater/) to monitor probe and ambient temperatures over Web Bluetooth. No account or backend is required. Cook history stays in your browser.

Choose **View sample cook** to try the charts, doneness presets, and rest timer without a probe.

Want to ask an AI how your cook is going? [Connect a local MCP client or browser agent](#follow-live-temperatures-with-ai).

![Sample ribeye cook showing probe and ambient temperatures, temperature history, and estimated finish time](docs/dashboard.png)

## Connect a probe

1. Open the dashboard in Chrome or Edge on macOS or Windows, or Chrome on Android. Safari and iOS don’t support Web Bluetooth.
2. Take the probe out of its charger and close the MEATER app on your phone.
3. Click **Connect probe** and select your device:
   - **MEATER or MEATER+:** Choose `MEATER` or `MEATER+`.
   - **MEATER Pro:** Keep the case nearby. Choose `MEATER+` or lowercase `meater2` (the case), not `MEATER2` (the probe).

**Connect probe** always requests the Bluetooth device list. **Reconnect** uses a remembered device without opening the list. If **Waiting for probe** persists, click **Scan for probes** and select the same device again.

Use **Plan cook** to set an alert. Expand **Rest** to change the size or enter a custom time. The next cook remembers your last cut and doneness. Click the target beneath the probe temperature to edit it.

**Timing details** shows elapsed time and when to take the food off the heat. **Focus mode** enlarges the readings and hides the chart. Keep the tab visible for alerts. The dashboard asks supported browsers to keep the screen awake during a cook.

To switch back to the MEATER app, open the probe’s **…** menu and choose **Release to phone**.

Cooking estimates are not safety checks. Verify [safe internal temperatures and rest times](https://www.foodsafety.gov/food-safety-charts/safe-minimum-internal-temperatures) before serving.

## Monitor multiple probes

Choose **Add probe** and pair each additional device separately. Use the pencil beside a probe’s name to label it. Each probe has its own plan, alerts, rest timer, and connection. Releasing one to your phone leaves the others running.

In **Temperature history**, select the probes to compare and switch between **Probe** and **Ambient**. Each cook is saved separately in this browser.

## Follow live temperatures with AI

### Browser agents

Give your agent access to the **existing connected dashboard tab**. A new tab or a remote fetch of [the homepage](https://energ.ee/meater/) can discover the [agent guide](https://energ.ee/meater/llms.txt) and [capabilities](https://energ.ee/meater/ai.json), but not your live cook.

Browsers that support [WebMCP](https://developer.chrome.com/docs/ai/webmcp/imperative-api) offer four read-only tools automatically: `get_temperatures`, `get_cook_status`, `wait_for_temperature` and `get_temperature_history`. They only use active probes in this tab, not stored cooks. Other browser agents can read the accessible probe regions, including rates of change and finish estimates when available. Neither path requires the local MCP server or its sharing switch.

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
3. Ask “What are the probe and ambient temperatures?” or “Watch the roast until it reaches 135°F.”

#### Local MCP tools

| Tool | What it does |
| --- | --- |
| `get_temperatures` | Lists shared probes, IDs and connection status. Live probes include internal and ambient temperatures, target and sample time. Defaults to °F; pass `unit: "C"` for Celsius. |
| `wait_for_temperature` | Takes a `probeId` from `get_temperatures`. Omit `threshold` for the next sample, or set one to check the current reading and wait if needed. Defaults to `internal` and `at_least`. |

For example, ask “Tell me when the smoker drops below 225°F.” The client can use `field: "ambient"`, `direction: "at_most"` and `threshold: 225`. Check for `reason: "threshold_met"` before treating a wait as successful. A call waits 30 seconds by default, up to 45 seconds. The client must repeat it for longer monitoring. Keep the dashboard open and use its cook alerts for time-sensitive notifications.

#### Troubleshooting

- **`sharing: false`** — Start the MCP client first, then enable sharing in the Chrome tab showing live temperatures. Turn it back on after a page reload or server restart.
- **`sharing: true` with an empty `probes` list** — The server is connected to a tab without an active probe. Check that you’re sharing the right tab, not a sample or saved cook.
- **“Couldn’t connect”** — Only one tab can share at a time. Turn sharing off in any other dashboard tab, including localhost. Check that Chrome allows local network access for the site and that the client started the server.

#### Privacy

Sharing is off by default. The local server accepts one tab from `https://energ.ee` or a local dashboard on port 5173 or 4173. It listens only on `127.0.0.1:38473`, keeps the latest snapshot in memory and discards it when sharing stops. No saved or sample cooks are shared. Your AI client may send probe names, readings and targets to its provider. Switch sharing off or close the tab to stop.

## Run locally

With Node.js 24 and npm installed, run from the repository root:

```sh
cd web
npm ci
npm run dev
```

Open the local `/meater/` URL printed by Vite.

This is an independent project, not affiliated with MEATER.

## License

[MIT License](LICENSE) © 2026 Ted Slesinski.
