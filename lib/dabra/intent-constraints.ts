/** Strip only explicit negative execution constraints, not payment/support questions.
 * Input is normalized by normalizePlatformQuery. This changes classification only;
 * no intent can execute a transaction or grant permission.
 */
export function withoutNegativeActions(text: string) {
  const action = '(?:book(?:ing)?|pay(?:ment)?|cancel(?:lation)?|refund)';
  const arabic = '(?:حجز|دفع|الغاء|استرداد|تحجز|تدفع|تلغي|احجز|ادفع)(?:ا)?';
  return text
    .replace(new RegExp(`\\bno\\s+${action}(?:\\s*(?:or|and|/)\\s*${action})*(?=\\s*(?:[.!?]|$))`, 'g'), ' ')
    .replace(new RegExp(`\\b(?:do not|don't|dont|never|without)\\s+${action}(?:\\s*(?:or|and|/)\\s*${action})*\\b`, 'g'), ' ')
    .replace(new RegExp(`(?:^|\\s)(?:و?لا|بدون|دون)\\s+${arabic}(?:\\s*(?:او|ولا|و|/)\\s*${arabic})*(?=\\s|[.!؟،,؛;]|$)`, 'g'), ' ');
}
