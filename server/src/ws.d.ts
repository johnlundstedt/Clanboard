declare module "ws" {
  interface WebSocketInstance {
    readyState: number;
    close(): void;
    send(data: string): void;
    on(event: string, cb: (...args: any[]) => void): void;
    once(event: string, cb: (...args: any[]) => void): void;
    off(event: string, cb: (...args: any[]) => void): void;
  }

  const WebSocket: {
    new (address: string, options?: { headers?: Record<string, string> }): WebSocketInstance;
  };

  export { WebSocket, type WebSocketInstance };
  export default WebSocket;
}
