// Desktop APIs provided by the running Obsidian installation.
declare module 'electron' {
  export const shell: {openExternal(url: string): Promise<void>; openPath(path: string): Promise<string>};
}
declare module '@electron/remote' {
  export function getCurrentWebContents(): {session: {flushStorageData(): void}};
  export const utilityProcess: {
    fork(path: string, args: string[], options: {stdio: 'ignore'; execArgv: string[]; serviceName: string}): {
      postMessage(message: string): void;
      on(event: 'message', cb: (data: string) => void): void;
      once(event: 'exit', cb: () => void): void;
      kill(): void;
    };
  };
}
declare namespace NodeJS {
  interface Process {
    parentPort?: {
      postMessage(value: string): void;
      on(event: 'message', cb: (event: {data: string}) => void): void;
    };
  }
}
