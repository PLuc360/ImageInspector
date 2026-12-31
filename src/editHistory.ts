/**
 * Undo and redo history of edits saved to image files.
 */
const MAX_ENTRIES_PER_FILE = 20;
const MAX_HISTORY_BYTES = 256 * 1024 * 1024;

export type HistoryKind = 'undo' | 'redo';

interface HistoryEntry {
  kind: HistoryKind;
  filePath: string;
  buffer: Buffer;
}

/**
 * Keeps previous file contents in memory, bounded per file and in total size.
 */
export class EditHistory {
  private readonly maxBytes: number;
  /** Entries of all files, from oldest to most recent. */
  private entries: HistoryEntry[] = [];

  /**
   * Creates an empty history.
   *
   * @param maxBytes Maximum memory used by all files. The most recent entry is always kept.
   */
  constructor(maxBytes = MAX_HISTORY_BYTES) {
    this.maxBytes = maxBytes;
  }

  /**
   * Returns the content restored by the next undo or redo.
   *
   * @param kind History side.
   * @param filePath Absolute image file path.
   * @returns File bytes, or undefined when there is nothing to restore.
   */
  peek(kind: HistoryKind, filePath: string): Buffer | undefined {
    return this.getFileEntries(kind, filePath).at(-1)?.buffer;
  }

  /**
   * Records a new edit, which discards the redo entries of the file.
   *
   * @param filePath Absolute image file path.
   * @param previousBuffer File bytes before the edit.
   */
  recordEdit(filePath: string, previousBuffer: Buffer): void {
    this.entries = this.entries.filter((entry) => entry.kind !== 'redo' || entry.filePath !== filePath);
    this.push({ kind: 'undo', filePath, buffer: previousBuffer });
  }

  /**
   * Records that the latest entry of one side was restored.
   *
   * @param kind History side that was restored.
   * @param filePath Absolute image file path.
   * @param replacedBuffer File bytes before the restoration.
   */
  recordRestore(kind: HistoryKind, filePath: string, replacedBuffer: Buffer): void {
    const restoredEntry = this.getFileEntries(kind, filePath).at(-1);
    this.entries = this.entries.filter((entry) => entry !== restoredEntry);
    this.push({ kind: kind === 'undo' ? 'redo' : 'undo', filePath, buffer: replacedBuffer });
  }

  /**
   * Lists the entries of one file.
   *
   * @param kind History side.
   * @param filePath Absolute image file path.
   * @returns Entries from oldest to most recent.
   */
  private getFileEntries(kind: HistoryKind, filePath: string): HistoryEntry[] {
    return this.entries.filter((entry) => entry.kind === kind && entry.filePath === filePath);
  }

  /**
   * Adds an entry and evicts the oldest ones beyond the limits.
   *
   * @param newEntry Entry to add.
   */
  private push(newEntry: HistoryEntry): void {
    this.entries.push(newEntry);

    const fileEntries = this.getFileEntries(newEntry.kind, newEntry.filePath);
    if (fileEntries.length > MAX_ENTRIES_PER_FILE) {
      this.entries.splice(this.entries.indexOf(fileEntries[0]), 1);
    }

    let totalBytes = this.entries.reduce((total, entry) => total + entry.buffer.length, 0);
    while (totalBytes > this.maxBytes && this.entries.length > 1) {
      totalBytes -= this.entries.shift()?.buffer.length ?? 0;
    }
  }
}
