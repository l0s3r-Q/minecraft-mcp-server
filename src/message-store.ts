interface StoredMessage {
  timestamp: number;
  username: string;
  content: string;
}

export type ChatListener = (username: string, content: string) => void;

const MAX_STORED_MESSAGES = 100;

export class MessageStore {
  private messages: StoredMessage[] = [];
  private maxMessages = MAX_STORED_MESSAGES;
  private listeners: ChatListener[] = [];

  addListener(listener: ChatListener): void {
    this.listeners.push(listener);
  }

  removeListener(listener: ChatListener): void {
    this.listeners = this.listeners.filter((l) => l !== listener);
  }

  addMessage(username: string, content: string): void {
    const message: StoredMessage = {
      timestamp: Date.now(),
      username,
      content,
    };

    this.messages.push(message);

    if (this.messages.length > this.maxMessages) {
      this.messages.shift();
    }

    for (const l of this.listeners) {
      try {
        l(username, content);
      } catch {
        /* ignore listener errors */
      }
    }
  }

  getRecentMessages(count: number = 10): StoredMessage[] {
    if (count <= 0) {
      return [];
    }
    return this.messages.slice(-count);
  }

  getMaxMessages(): number {
    return this.maxMessages;
  }
}
