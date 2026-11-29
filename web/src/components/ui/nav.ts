// One definition drives the sidebar, the phone tab bar and the "More" page. Labels are English;
// components show t(label). i18n keys: every label and hint below has a Hindi entry in lib/i18n/hi/.
// Deliberately short: six daily screens. Everything analytical (profit, forecast, what to buy,
// what-if, daily report, day close) lives one tap inside "Reports".
import { BoxIcon, CartIcon, ChartIcon, ClockIcon, GearIcon, HelpIcon, HomeIcon, MicIcon, ReceiptIcon, SunIcon, UsersIcon } from "@/components/ui/icons";

export type NavItem = {
  href: string;
  label: string;
  hint: string;
  icon: typeof HomeIcon;
  /** Other routes that belong to this item, so the menu keeps showing where you are. */
  also?: string[];
};

export const MAIN: NavItem[] = [
  { href: "/", label: "Home", hint: "Today at a glance", icon: HomeIcon },
  { href: "/sell", label: "Sell", hint: "Make a new bill", icon: CartIcon },
  { href: "/inventory", label: "Inventory", hint: "Items, shortfalls and dead stock", icon: BoxIcon },
  { href: "/customers", label: "Customers", hint: "Who owes how much", icon: UsersIcon },
  { href: "/expenses", label: "Expenses", hint: "Rent, bills and supplier payments", icon: ReceiptIcon },
  { href: "/reports", label: "Reports", hint: "Profit, forecast and decisions", icon: ChartIcon, also: ["/profit", "/forecast", "/plan", "/simulate", "/sales", "/day"] },
];

export const FOOTER: NavItem[] = [
  { href: "/setup", label: "Shop Setup", hint: "Open a new shop or load the demo", icon: GearIcon },
  { href: "/help", label: "Help", hint: "How to use the app", icon: HelpIcon },
];

/** Phone tab bar: the four tasks done all day, then More. */
export const TABS = MAIN.slice(0, 4);
export const MORE: NavItem = { href: "/more", label: "More", hint: "Everything else", icon: ClockIcon };

/** The "More" page: what the tab bar has no room for. */
export const MORE_ITEMS: NavItem[] = [
  MAIN[4],
  MAIN[5],
  { href: "/day", label: "My Day", hint: "Morning to night, balance the cash", icon: SunIcon },
  { href: "/assistant", label: "Voice assistant", hint: "Do anything by speaking", icon: MicIcon },
  ...FOOTER,
];

export const isActive = (item: NavItem | string, path: string) => {
  const href = typeof item === "string" ? item : item.href;
  const hit = (h: string) => (h === "/" ? path === "/" : path === h || path.startsWith(`${h}/`));
  return hit(href) || (typeof item !== "string" && (item.also ?? []).some(hit));
};
