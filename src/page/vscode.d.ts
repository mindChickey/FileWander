declare function acquireVsCodeApi(): {
  postMessage(message: import('../protocol').PageToHost): void;
};

declare const filewanderKeys: import('../protocol').KeyMap;
