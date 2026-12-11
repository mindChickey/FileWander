import type { Listed } from '../listing';
import type { KeyMap, PageToHost, QueryMatch, ViewState } from '../protocol';

export interface PageElements {
  pathEl: HTMLElement;
  createButton: HTMLButtonElement;
  terminalButton: HTMLButtonElement;
  followButton: HTMLButtonElement;
  gotoButton: HTMLButtonElement;
  noteEl: HTMLElement;
  list: HTMLElement;
  rowProbe: HTMLElement;
  listSpacer: HTMLElement;
  listWindow: HTMLElement;
  queryInput: HTMLInputElement;
}

export interface VsCodeApi {
  postMessage(message: PageToHost): void;
}

export const listPad = 4;
export const overscan = 8;

export const session = {
  elements: null as PageElements | null,
  vscode: null as VsCodeApi | null,
  keys: null as KeyMap | null,
  state: {
    type: 'state',
    cwd: '',
    entries: [] as Listed[],
    index: 0,
    showHidden: false,
    error: '',
    query: '',
    matches: null,
  } as ViewState,
  rowHeightPx: 0,
  paintedStart: -1,
  paintedEnd: -1,
  paintedHeight: 0,
  paintedSignature: '',
  suppressScroll: false,
  scrollScheduled: false,
  layingOut: false,
  activeMatches: null as QueryMatch[] | null,
  queryMode: false,
  retainQuery: false,
  querySeq: 0,
  appliedSeq: 0,
  armEnter: false,
  blurTimer: 0,
  previewHold: false,
  chord: [] as string[],
  chordTimer: 0,
  queryNudgeTimer: 0,
};

export const calls = {
  render(): void {},
  submitQuery(_index?: number): void {},
};

export function els(): PageElements {
  const elements = session.elements;
  if (!elements) {
    throw new Error('FileWander page is not started');
  }
  return elements;
}

export function post(message: PageToHost): void {
  const vscode = session.vscode;
  if (!vscode) {
    throw new Error('FileWander page is not started');
  }
  vscode.postMessage(message);
}
