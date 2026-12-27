const TOKEN_PATTERN = /^([1-9]\d*)\.([1-9]\d*)\.(0|[1-9]\d*)\.([A-Za-z0-9_-]{43})$/;

export const SCAN_MEMORY_MS = 3000;

const STUDENT_MEAL_RESULTS = ['checked_in', 'already_checked_in'];

function studentMealOf(text) {
  const match = TOKEN_PATTERN.exec(text);
  return match ? `${match[1]}.${match[2]}` : null;
}

export function createScanMemory() {
  const codes = new Map();
  const studentMeals = new Map();

  function forgetOld(nowMs) {
    for (const seen of [codes, studentMeals]) {
      for (const [key, lastSeen] of seen) {
        if (nowMs - lastSeen >= SCAN_MEMORY_MS) {
          seen.delete(key);
        }
      }
    }
  }

  function check(text, nowMs, inFlight) {
    forgetOld(nowMs);
    const studentMeal = studentMealOf(text);
    let remembered = false;
    if (codes.has(text)) {
      codes.set(text, nowMs);
      remembered = true;
    }
    if (studentMeal !== null && studentMeals.has(studentMeal)) {
      studentMeals.set(studentMeal, nowMs);
      remembered = true;
    }
    if (remembered || inFlight) {
      return 'ignore';
    }
    return 'send';
  }

  function remember(text, result, nowMs) {
    forgetOld(nowMs);
    const studentMeal = studentMealOf(text);
    if (studentMeal !== null && STUDENT_MEAL_RESULTS.includes(result)) {
      studentMeals.set(studentMeal, nowMs);
    } else {
      codes.set(text, nowMs);
    }
  }

  return { check, remember };
}
