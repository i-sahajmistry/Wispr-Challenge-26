/** Today's date in India (YYYY-MM-DD), used to resolve relative dates like "40 din pehle". */
export function todayInIndia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}
