// Телефон точки: «095-780-63-55», «+38 (095) 780 63 55», «957806355» (таблица съела ноль) → «+380957806355».
// Пусто → '', не похоже на номер → null. Украинские номера без кода страны; остальные – с «+».
export function parsePhone(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  if (/[^\d\s()+.\-–]/.test(s)) return null;
  const d = s.replace(/\D/g, '');
  if (/^380\d{9}$/.test(d)) return `+${d}`;
  if (/^0\d{9}$/.test(d)) return `+38${d}`;
  if (/^[1-9]\d{8}$/.test(d) && !s.startsWith('+')) return `+380${d}`;
  if (s.startsWith('+') && !d.startsWith('380') && /^[1-9]\d{7,14}$/.test(d)) return `+${d}`;
  return null;
}
