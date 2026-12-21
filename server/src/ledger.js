export async function addLedgerEntry(
  client,
  { eventType, actorId, studentId = null, mealId = null, details = {} },
) {
  await client.query(
    `INSERT INTO ledger (event_type, actor_id, student_id, meal_id, details)
     VALUES ($1, $2, $3, $4, $5)`,
    [eventType, actorId, studentId, mealId, JSON.stringify(details)],
  );
}
