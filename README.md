# The official unofficial MEATER dashboard

[Open the dashboard](https://energ.ee/meater/) to monitor probe and ambient temperatures over Web Bluetooth. No account or backend is required. Cook history stays in your browser.

Choose **View sample cook** to try the charts, doneness presets, and rest timer without a probe.

## Connect a probe

1. Open the dashboard in Chrome or Edge on macOS or Windows, or Chrome on Android. Safari and iOS don’t support Web Bluetooth.
2. Take the probe out of its charger and close the MEATER app on your phone.
3. Click **Connect probe** and select your device:
   - **MEATER or MEATER+:** Choose `MEATER` or `MEATER+`.
   - **MEATER Pro:** Keep the case nearby. Choose `MEATER+` or lowercase `meater2` (the case), not `MEATER2` (the probe).

Use **Plan cook** to set a temperature alert and a suggested or custom rest time. Keep the tab open and your device awake for alerts. Choose **Release to phone** to switch back to the MEATER app.

Cooking estimates are not safety checks. Verify [safe internal temperatures and rest times](https://www.foodsafety.gov/food-safety-charts/safe-minimum-internal-temperatures) before serving.

## Run locally

With Node.js 24 and npm installed, run from the repository root:

```sh
cd web
npm ci
npm run dev
```

Open the local `/meater/` URL printed by Vite.

This is an independent project, not affiliated with MEATER.
