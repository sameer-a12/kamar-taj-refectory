export const APP_TIME_ZONE = 'Asia/Kolkata';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const MEAL_TYPE_NAMES = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
};

const IST_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function pad(value) {
  return String(value).padStart(2, '0');
}

function toMs(value) {
  return typeof value === 'number' ? value : Date.parse(value);
}

function istParts(ms) {
  const parts = {};
  for (const part of IST_FORMAT.formatToParts(new Date(ms))) {
    parts[part.type] = part.value;
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

function addDays(dateText, days) {
  const [year, month, day] = dateText.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function istClock(value) {
  const parts = istParts(toMs(value));
  return `${pad(parts.hour)}:${pad(parts.minute)}`;
}

export function formatIstClock(value) {
  return istClock(value);
}

export function formatIstTime(value) {
  return `${istClock(value)} IST`;
}

export function formatServingTime(start, end) {
  return `${istClock(start)} – ${istClock(end)} IST`;
}

export function formatIstDateTime(value) {
  const parts = istParts(toMs(value));
  return `${parts.day} ${MONTHS[parts.month - 1]} ${parts.year}, ${pad(parts.hour)}:${pad(parts.minute)} IST`;
}

export function formatMealDate(mealDate) {
  const [year, month, day] = mealDate.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

export function istDateOf(value) {
  const parts = istParts(toMs(value));
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function dayLabel(mealDate, nowMs) {
  const today = istDateOf(nowMs);
  if (mealDate === today) {
    return 'Today';
  }
  if (mealDate === addDays(today, 1)) {
    return 'Tomorrow';
  }
  return formatMealDate(mealDate);
}

export function mealTypeName(mealType) {
  return MEAL_TYPE_NAMES[mealType] ?? mealType;
}

export function mealTitle(meal, nowMs) {
  const label = dayLabel(meal.mealDate, nowMs);
  const day = label === 'Today' || label === 'Tomorrow' ? label.toLowerCase() : label;
  return `${mealTypeName(meal.mealType)}, ${day}`;
}

export function greetingFor(nowMs) {
  const { hour } = istParts(nowMs);
  if (hour < 12) {
    return 'Good morning';
  }
  if (hour < 17) {
    return 'Good afternoon';
  }
  return 'Good evening';
}

export function toIstIso(date, time) {
  const clock = time.length === 5 ? `${time}:00` : time;
  return `${date}T${clock}+05:30`;
}

export function countdownText(msLeft) {
  if (!(msLeft > 0)) {
    return 'Locked';
  }
  const totalSeconds = Math.ceil(msLeft / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `Locks in ${hours}h ${pad(minutes)}m ${pad(seconds)}s`;
  }
  return `Locks in ${minutes}m ${pad(seconds)}s`;
}
