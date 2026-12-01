declare module 'node:crypto' {
  export function createHash(algorithm: string): {
    update(data: string, inputEncoding?: 'utf8'): {
      digest(outputEncoding: 'hex'): string;
    };
  };
}