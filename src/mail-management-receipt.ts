export type MailId = string | number;
export type MailManagementReceipt = {
  completed: MailId[];
  incomplete: MailId[];
  unknown: MailId[];
  error?: string | null;
};

export class MailManagementFailure extends Error {
  constructor(readonly receipt?: MailManagementReceipt) {
    super(receipt?.error ?? "mail_management_failed");
  }
}

// A partial response can carry useful counts, but only if every requested
// message occurs exactly once across all three groups, with its original type.
export function requireMailConfirmation(ids: readonly MailId[], receipt: MailManagementReceipt | null) {
  if (!receipt || !Array.isArray(receipt.completed) || !Array.isArray(receipt.incomplete) ||
    !Array.isArray(receipt.unknown) || (receipt.error != null &&
      (typeof receipt.error !== "string" || !receipt.error.trim()))) throw new MailManagementFailure();

  const remaining = new Set(ids);
  if (!remaining.size || remaining.size !== ids.length) throw new MailManagementFailure();
  for (const group of [receipt.completed, receipt.incomplete, receipt.unknown]) {
    for (const id of group) {
      if (!remaining.delete(id)) throw new MailManagementFailure();
    }
  }
  if (remaining.size) throw new MailManagementFailure();
  if (receipt.error || receipt.incomplete.length || receipt.unknown.length) {
    throw new MailManagementFailure(receipt);
  }
}
