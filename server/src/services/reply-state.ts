import { sql, type SQL } from 'drizzle-orm';

/**
 * Whether this received message has a recorded reply. The outgoing message
 * must belong to the same mailbox and follow this message, not an earlier
 * message in the thread. Sent drafts cover a reply before Sent-folder sync.
 */
export function hasReplySql(m: { id: SQL; accountId: SQL; threadId: SQL; messageId: SQL; date: SQL; answered: SQL }): SQL {
  return sql`(${m.answered}
    OR EXISTS (
      SELECT 1 FROM messages outgoing
      JOIN folders sf ON sf.id = outgoing.folder_id
      WHERE outgoing.account_id = ${m.accountId}
        AND sf.special_use = '\\Sent'
        AND (outgoing.date, outgoing.id) > (${m.date}, ${m.id})
        AND (outgoing.thread_id = ${m.threadId}
          OR (${m.messageId} IS NOT NULL AND
              (outgoing.in_reply_to = ${m.messageId} OR ${m.messageId} = ANY(outgoing.references))))
    )
    OR EXISTS (
      SELECT 1 FROM drafts d
      WHERE d.account_id = ${m.accountId} AND d.status = 'sent'
        AND d.mode IN ('reply', 'replyAll') AND d.sent_at >= ${m.date}
        AND d.source_message_id = ${m.id}
    )
  )`;
}
