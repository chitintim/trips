/** The one icon set. Screens name a meaning, not a picture; the drawings are lucide's (only the ones listed here are bundled). */
import {
  Archive, ArrowLeftRight, Backpack, Ban, Banknote, BedDouble, Bell, Bus, CalendarDays, Camera, Car, ChartColumn, ChartPie, Check, ChevronDown, ChevronLeft,
  ChevronRight, ChevronUp, CircleAlert, CircleCheck, CircleHelp, Clock, Coins, Copy, Download, Ellipsis, ExternalLink, EyeOff, FileText, Flag, HeartPulse, House,
  Image, Info, KeyRound, Landmark, Lightbulb, Link, ListChecks, Lock, LogOut, Luggage, Mail, Map, MapPin, Megaphone, MessageCircle, Moon, Mountain, Package,
  Pencil, Plane, PlaneLanding, PlaneTakeoff, Plus, Receipt, RefreshCw, Scale, Search, Send, Settings, Share2, ShieldCheck, SlidersHorizontal, Sparkles, Star, Sun,
  Ticket, TrainFront, Trash2, TriangleAlert, Trophy, Undo2, Upload, User, UserPlus, Users, Utensils, Wallet, WifiOff, X, type LucideIcon,
} from 'lucide-react'

export const ICONS = {
  // the frame
  today: Sun, plan: CalendarDays, money: Wallet, people: Users, add: Plus, back: ChevronLeft, forward: ChevronRight, down: ChevronDown, up: ChevronUp, close: X,
  more: Ellipsis, search: Search, external: ExternalLink, refresh: RefreshCw, undo: Undo2,
  // things
  question: CircleHelp, idea: Lightbulb, receipt: Receipt, note: Megaphone, message: MessageCircle, todos: ListChecks, bring: Backpack, ticket: Ticket, pin: MapPin,
  map: Map, camera: Camera, image: Image, file: FileText, link: Link, mail: Mail, package: Package, flag: Flag, trophy: Trophy, star: Star, home: House,
  mountain: Mountain, luggage: Luggage, person: User, 'person-add': UserPlus, key: KeyRound, sparkles: Sparkles,
  // getting about, sleeping, eating
  plane: Plane, arrive: PlaneLanding, depart: PlaneTakeoff, train: TrainFront, bus: Bus, car: Car, bed: BedDouble, food: Utensils,
  // money
  swap: ArrowLeftRight, cash: Banknote, bank: Landmark, coins: Coins, balance: Scale, 'chart-pie': ChartPie, 'chart-bars': ChartColumn,
  // doing
  edit: Pencil, delete: Trash2, archive: Archive, hide: EyeOff, leave: LogOut, settings: SlidersHorizontal, tools: Settings, copy: Copy, share: Share2, send: Send,
  download: Download, upload: Upload,
  // states
  check: Check, done: CircleCheck, clock: Clock, night: Moon, bell: Bell, lock: Lock, warning: TriangleAlert, error: CircleAlert, info: Info, offline: WifiOff,
  blocked: Ban, health: HeartPulse, shield: ShieldCheck,
} satisfies Record<string, LucideIcon>

export type IconName = keyof typeof ICONS
