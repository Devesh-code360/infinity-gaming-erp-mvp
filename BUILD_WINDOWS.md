# Windows build instructions

The project is an MVP and requires an active internet connection for browser access and live updates.

Build the Windows launcher:

```powershell
npm install
npm run build:windows
```

The output is written to `dist/Infinity-Gaming-ERP.exe`. Keep `gaming_center.db` beside the executable so data persists between runs.

The source package is written to `dist/Infinity-Gaming-ERP-MVP-source.zip`.
