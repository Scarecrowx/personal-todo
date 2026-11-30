// Capacitor 配置：把同一份 dist 打包成 Android 应用
// 注意：局域网同步走 http://192.168.x.x，需要在 AndroidManifest 中允许明文流量
// （README「Android 打包」一节有说明）。
export default {
  appId: 'app.todo.local',
  appName: 'ToDo',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
  },
};
