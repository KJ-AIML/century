-- One exchange per card. A later note or a busy neighbouring project cannot
-- bury a question. Formal owner and supplier questions have their own UI.
WITH replies AS (
  SELECT r.task_id, r.reply_to, max(r.seq) AS last_reply
  FROM tasks t JOIN messages r ON r.task_id=t.id
  WHERE t.workspace_id=?1 AND r.reply_to IS NOT NULL
  GROUP BY r.task_id,r.reply_to
), ranked AS (
  SELECT q.seq, r.last_reply,
    sum(r.last_reply IS NULL) OVER (PARTITION BY q.task_id) AS unanswered,
    row_number() OVER (
      PARTITION BY q.task_id ORDER BY (r.last_reply IS NULL) DESC,coalesce(r.last_reply,q.seq) DESC
    ) AS position
  FROM tasks t JOIN messages q ON q.task_id=t.id
  LEFT JOIN replies r ON r.task_id=q.task_id AND r.reply_to=q.id
  WHERE t.workspace_id=?1 AND q.kind='question' AND q.session_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM project_inputs i WHERE i.question_id=q.id)
)
SELECT q.task_id AS taskId, q.id AS questionId, q.author, q.session_id AS sessionId,
       q.recipient_id AS recipientId, substr(q.body,1,360) AS question,
       r.id AS replyId, r.author AS replyAuthor, r.session_id AS replySessionId,
       substr(r.body,1,360) AS reply, ranked.unanswered
FROM ranked JOIN messages q ON q.seq=ranked.seq
LEFT JOIN messages r ON r.seq=ranked.last_reply
WHERE ranked.position=1 ORDER BY q.task_id
