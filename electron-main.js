const { app, BrowserWindow } = require('electron');
const path = require('path');

// Force the dedicated/discrete GPU (NVIDIA/AMD) instead of integrated graphics
app.commandLine.appendSwitch('force_high_performance_gpu');

// Ensure hardware WebGL acceleration is never blacklisted and maximize GPU throughput
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

// Prevent Windows from throttling rendering speed
app.commandLine.appendSwitch('disable-renderer-backgrounding');

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    autoHideMenuBar: true, // Hides the default File/Edit/View top menu
    backgroundColor: '#000000', // Prevents a bright white flash while loading
	icon: path.join(__dirname, 'assets/images/icon.ico'),
    webPreferences: {
      contextIsolation: true,
      backgroundThrottling: false // Keeps FPS uncapped even if the window loses focus briefly
    }
  });

  win.loadFile('index.html');
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
