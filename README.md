# The official unofficial MEATER dashboard

[Open the dashboard](https://energ.ee/meater/) to monitor probe and ambient temperatures over Web Bluetooth. No account or backend is required. Cook history stays in your browser.

Choose **View sample cook** to try the charts, doneness presets, and rest timer without a probe.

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

The optional local MCP server lets an AI client read the dashboard without making a second Bluetooth connection. Use Node.js 24 on the same computer as Chrome. From this repository:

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

`get_temperatures` returns the latest readings and targets in °F or °C. `wait_for_temperature` waits up to 45 seconds for the next reading or a threshold. Your client must repeat the call for longer monitoring. Keep the dashboard open and use its cook alerts, not the AI, for time-sensitive notifications.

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
