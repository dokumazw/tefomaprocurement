import React, { useState, useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { cn } from '../../lib/utils'
import Logo from '../components/Logo'
import { 
  LayoutDashboard, 
  Users, 
  FileText, 
  ShoppingCart, 
  FileSearch, 
  Bell, 
  UserCircle, 
  AlertTriangle, 
  Loader2, 
  Package,
  ClipboardList,
  Plus,
  CheckSquare,
  BarChart3,
  Truck,
  ArrowLeftRight,
  Building2,
  MapPin,
  FileCheck,
  DollarSign,
  CreditCard,
  TrendingUp,
  Send,
  Archive,
  Settings,
  ShieldCheck,
  Landmark,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Wallet,
  Menu,
  X
} from 'lucide-react'
import { ChevronDown } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useModalBehaviour } from '../components/Modal'
import { isProcurementHead } from '@fossil/shared'
import { notificationsAPI, dashboardAPI } from '../lib/api'
import { DATA_CHANGED_EVENT } from '../services/http'

// Badge counts younger than this are reused when moving between pages.
const BADGES_STALE_MS = 30000

// Role-based navigation configuration.
//
// Items are grouped into sections so a role's whole menu fits on screen
// without scrolling: only one section is open at a time, and the section
// holding the current page opens by itself. Profile lives on the user card
// above the menu rather than in it.
const supplierSection = (extra: any[] = []) => ({
  name: "Suppliers", icon: Users, children: [
    { name: 'All Suppliers', href: '/app/suppliers', icon: Users },
    { name: 'Performance', href: '/app/suppliers/analytics/performance', icon: TrendingUp },
    { name: 'Compliance', href: '/app/suppliers/analytics/compliance', icon: BarChart3 },
    { name: 'Evaluations', href: '/app/suppliers/evaluations', icon: ClipboardList },
    { name: 'Contracts', href: '/app/contracts', icon: FileText },
    ...extra
  ]
})

const bankChanges = { name: 'Banking Changes', href: '/app/bank-changes', icon: Landmark }

// Requisitions bought from petty cash. Procurement works it; finance, the COO
// and the administrator read it.
const pettyCashLink = { name: 'Petty Cash', href: '/app/petty-cash', icon: Wallet }

const roleNavigation: any = {
  // Runs the system. Suppliers and purchase orders are read-only views; the
  // procurement steps themselves belong to the business roles.
  admin: [
    { name: "Dashboard", href: "/app", icon: LayoutDashboard },
    { name: "Organisation", icon: Building2, children: [
      { name: "Staff Team", href: "/app/users", icon: Users },
      { name: "Departments", href: "/app/departments", icon: Building2 },
      { name: "Sites", href: "/app/sites", icon: MapPin },
    ] },
    supplierSection(),
    { name: "Oversight", icon: FileCheck, children: [
      { name: "Purchase Orders", href: "/app/purchase-orders", icon: ShoppingCart },
      pettyCashLink,
      { name: "Reports", href: "/app/reports", icon: BarChart3 },
      { name: "Audit Logs", href: "/app/audit-logs", icon: FileCheck },
    ] },
    { name: "Notifications", href: "/app/notifications", icon: Bell },
  ],

  department_head: [
    { name: "Dashboard", href: "/app", icon: LayoutDashboard },
    { name: "Approvals", href: "/app/approvals", icon: CheckSquare },
    { name: "Requisitions", icon: ClipboardList, children: [
      { name: "Team Requisitions", href: "/app/requisitions?view=team", icon: Users },
      { name: "My Requisitions", href: "/app/requisitions?view=mine", icon: ClipboardList },
    ] },
    { name: "Reports", href: "/app/reports", icon: BarChart3 },
    { name: "Notifications", href: "/app/notifications", icon: Bell },
  ],

  end_user: [
    { name: "Dashboard", href: "/app", icon: LayoutDashboard },
    { name: "My Requisitions", href: "/app/requisitions", icon: ClipboardList },
    { name: "Notifications", href: "/app/notifications", icon: Bell },
  ],

  procurement_officer: [
    { name: "Dashboard", href: "/app", icon: LayoutDashboard },
    { name: "Sourcing", icon: ShoppingCart, children: [
      { name: "Requisitions", href: "/app/requisitions", icon: ClipboardList },
      { name: "RFQs", href: "/app/rfqs", icon: FileSearch },
      { name: "Quotations", href: "/app/quotations", icon: FileText },
      { name: "Purchase Orders", href: "/app/purchase-orders", icon: ShoppingCart },
      pettyCashLink,
    ] },
    supplierSection([bankChanges]),
    { name: "Reports", href: "/app/reports", icon: BarChart3 },
    { name: "Notifications", href: "/app/notifications", icon: Bell },
  ],

  // Head of the Procurement department: full procurement access plus the
  // department-head approval queue.
  procurement_head: [
    { name: "Dashboard", href: "/app", icon: LayoutDashboard },
    { name: "Sign-offs", icon: ShieldCheck, children: [
      { name: "Authorizations", href: "/app/authorizations", icon: ShieldCheck },
      { name: "Approvals", href: "/app/approvals", icon: CheckSquare },
    ] },
    { name: "Sourcing", icon: ShoppingCart, children: [
      { name: "Requisitions", href: "/app/requisitions", icon: ClipboardList },
      { name: "RFQs", href: "/app/rfqs", icon: FileSearch },
      { name: "Quotations", href: "/app/quotations", icon: FileText },
      { name: "Purchase Orders", href: "/app/purchase-orders", icon: ShoppingCart },
      pettyCashLink,
    ] },
    supplierSection([bankChanges]),
    { name: "Reports", href: "/app/reports", icon: BarChart3 },
    { name: "Notifications", href: "/app/notifications", icon: Bell },
  ],

  finance: [
    { name: "Dashboard", href: "/app", icon: LayoutDashboard },
    { name: "Approvals", href: "/app/approvals", icon: CheckSquare },
    { name: "Payables", icon: CreditCard, children: [
      { name: "Invoices", href: "/app/invoices", icon: FileText },
      { name: "Payments", href: "/app/payments", icon: CreditCard },
      { name: "Purchase Orders", href: "/app/purchase-orders", icon: ShoppingCart },
      pettyCashLink,
    ] },
    { name: "Budgets", href: "/app/budgets", icon: DollarSign },
    // Finance has no Suppliers section; it reads the contracts register.
    { name: "Contracts", href: "/app/contracts", icon: FileText },
    { name: "Reports", href: "/app/reports", icon: BarChart3 },
    { name: "Notifications", href: "/app/notifications", icon: Bell },
  ],

  coo: [
    { name: "Dashboard", href: "/app", icon: LayoutDashboard },
    { name: "Approvals", href: "/app/approvals", icon: CheckSquare },
    supplierSection(),
    pettyCashLink,
    { name: "Reports", href: "/app/reports", icon: BarChart3 },
    { name: "Notifications", href: "/app/notifications", icon: Bell },
  ],

  stores_officer: [
    { name: "Dashboard", href: "/app", icon: LayoutDashboard },
    { name: "Receiving", icon: Truck, children: [
      { name: "PR Stores Review", href: "/app/stores-pr-review", icon: ClipboardList },
      { name: "Deliveries (GRV)", href: "/app/deliveries", icon: Truck },
      { name: "Store Requisitions", href: "/app/store-requisitions", icon: Package },
    ] },
    { name: "Stock", icon: Package, children: [
      { name: "Inventory", href: "/app/inventory", icon: Package },
      { name: "Stock Movements", href: "/app/stock-movements", icon: ArrowLeftRight },
      { name: "Stock Transfers", href: "/app/stock-transfers", icon: Truck },
      { name: "Restock Requests", href: "/app/requisitions", icon: ShoppingCart },
    ] },
    { name: "Reports", href: "/app/reports", icon: BarChart3 },
    { name: "Notifications", href: "/app/notifications", icon: Bell },
  ],

  supplier: [
    { name: "Dashboard", href: "/app", icon: LayoutDashboard },
    { name: "Bidding", icon: FileSearch, children: [
      { name: "My RFQs", href: "/app/my-rfqs", icon: FileSearch },
      { name: "Submitted Quotations", href: "/app/my-submitted-quotations", icon: FileText },
    ] },
    { name: "Orders", icon: ShoppingCart, children: [
      { name: "Purchase Orders", href: "/app/my-purchase-orders", icon: ShoppingCart },
      { name: "Deliveries", href: "/app/my-deliveries", icon: Truck },
      { name: "Invoices", href: "/app/my-invoices", icon: FileText },
    ] },
    { name: "Account", icon: Building2, children: [
      { name: "Company Profile", href: "/app/supplier-profile", icon: Building2 },
      { name: "KYS Documents", href: "/app/my-kys", icon: ShieldCheck },
    ] },
    { name: "Notifications", href: "/app/notifications", icon: Bell },
  ],
}

/**
 * Count beside a menu item. Unread notifications are red — they are the alert.
 * Work queues are amber, so a full inbox and a full in-tray do not read as the
 * same kind of urgency. Collapsed, the count shrinks to a dot.
 */
function NavBadge({ count, collapsed = false, tone = 'work' }: { count: number; collapsed?: boolean; tone?: 'alert' | 'work' }) {
  if (count <= 0) return null
  const colour = tone === 'alert' ? 'bg-red-500' : 'bg-amber-500'

  return collapsed ? (
    <span className={cn('absolute top-1.5 right-3 h-2 w-2 rounded-full', colour)} />
  ) : (
    <span
      className={cn(
        'min-w-[1.25rem] h-5 px-1.5 flex items-center justify-center rounded-full text-white text-[11px] font-semibold',
        colour
      )}
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

export function SidebarLayout({ children }: any) {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, logout } = useAuth()
  const [showLogoutModal, setShowLogoutModal] = useState<any>(false)
  const [isLoggingOut, setIsLoggingOut] = useState<any>(false)
  const [unreadCount, setUnreadCount] = useState(0)
  // Work waiting on this user, keyed by nav href. The server decides which
  // counts a role gets, so the sidebar needs no per-role rules of its own.
  const [actionCounts, setActionCounts] = useState<Record<string, number>>({})

  // When the badges were last fetched, and the loader for the current user.
  const badgesLoadedAt = useRef(0)
  const loadBadgesRef = useRef<() => void>(() => {})

  useEffect(() => {
    let cancelled = false

    const loadBadges = async () => {
      if (!user) return
      badgesLoadedAt.current = Date.now()

      // Fetched together on one timer: two independent polls would double the
      // request rate for what is drawn as a single row of numbers.
      const [unread, actions] = await Promise.allSettled([
        notificationsAPI.getUnreadCount(),
        dashboardAPI.getActionCounts()
      ])

      if (cancelled) return

      if (unread.status === 'fulfilled' && unread.value.data.success) {
        setUnreadCount(unread.value.data.count ?? unread.value.data.data?.count ?? 0)
      }

      if (actions.status === 'fulfilled' && actions.value.data.success) {
        setActionCounts(actions.value.data.data || {})
      }
      // Failures are ignored: the badges are an aid, and a counting problem
      // must never stop the navigation itself rendering.
    }
    loadBadgesRef.current = loadBadges

    // An approval, submission or any other write changes what is waiting, so
    // refresh then (once per burst of writes) rather than on every page change.
    let writeTimer: ReturnType<typeof setTimeout> | undefined
    const onDataChanged = () => {
      clearTimeout(writeTimer)
      writeTimer = setTimeout(loadBadges, 400)
    }
    window.addEventListener(DATA_CHANGED_EVENT, onDataChanged)

    loadBadges()
    // Background tabs skip the poll; returning to the tab catches up below.
    const interval = setInterval(() => {
      if (!document.hidden) loadBadges()
    }, 60000)
    return () => {
      cancelled = true
      clearInterval(interval)
      clearTimeout(writeTimer)
      window.removeEventListener(DATA_CHANGED_EVENT, onDataChanged)
    }
  }, [user?._id, user?.id])

  // Moving between pages refreshes only counts that have gone stale.
  useEffect(() => {
    if (Date.now() - badgesLoadedAt.current > BADGES_STALE_MS) loadBadgesRef.current()
  }, [location.pathname])

  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden && Date.now() - badgesLoadedAt.current > BADGES_STALE_MS) loadBadgesRef.current()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const handleLogout = async () => {
    setIsLoggingOut(true)
    await new Promise((resolve: any) => setTimeout(resolve, 800))
    logout()
    setIsLoggingOut(false)
    setShowLogoutModal(false)
    navigate('/')
  }

  // Get navigation items for current user's role. The procurement department
  // head gets a combined procurement + approvals menu. An unrecognised role
  // gets no menu rather than the admin's.
  const procurementHead = isProcurementHead(user)
  const navigation = procurementHead
    ? roleNavigation.procurement_head
    : roleNavigation[user?.role] || []

  const getRoleDisplayName = (role: any) => {
    if (procurementHead) return 'Head of Procurement'
    const names: any = {
      admin: 'System Administrator',
      procurement_officer: 'Procurement Officer',
      department_head: 'Department Head',
      end_user: 'End User',
      finance: 'Finance Manager',
      coo: 'Chief Operating Officer',
      stores_officer: 'Stores Officer',
      supplier: 'Supplier'
    }
    return names[role] || role
  }

  const profileHref = user?.role === 'supplier' ? '/app/supplier-profile' : '/app/profile'

  // Whether the current page is under this link's path, whatever its query.
  const isPathActive = (href?: string): boolean => {
    if (!href) return false
    if (href === '/app') return location.pathname === '/app'
    return location.pathname.startsWith(href.split('?')[0])
  }

  // The link itself is the current page. Two links to one page (a head's own
  // and team requisitions) are told apart by their query.
  const isHrefActive = (href?: string): boolean => {
    if (!isPathActive(href)) return false
    const query = href!.split('?')[1]
    if (!query) return true
    const current = new URLSearchParams(location.search)
    return Array.from(new URLSearchParams(query)).every(([key, value]) => current.get(key) === value)
  }

  // Notifications keep their unread count; every other item shows whatever
  // the server says is waiting on this user.
  const badgeFor = (href?: string): number =>
    !href ? 0 : href === '/app/notifications' ? unreadCount : actionCounts[href] || 0

  // Sections open one at a time, so the menu never grows past the screen.
  // `null` means "whichever section holds the current page".
  const [openSection, setOpenSection] = useState<string | null>(null)
  useEffect(() => { setOpenSection(null) }, [location.pathname])

  const sectionIsOpen = (item: any): boolean =>
    openSection === null
      ? item.children.some((c: any) => isPathActive(c.href))
      : openSection === item.name

  const toggleSection = (item: any) =>
    setOpenSection(sectionIsOpen(item) ? '' : item.name)

  // Below the md breakpoint the menu is a drawer over the page, opened from the
  // top bar, rather than a rail that takes width the page needs.
  const [isPhone, setIsPhone] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
  )
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)')
    const onChange = () => setIsPhone(query.matches)
    onChange()
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  useEffect(() => { setMobileNavOpen(false) }, [location.pathname, location.search])
  useEffect(() => { if (!isPhone) setMobileNavOpen(false) }, [isPhone])
  // Locks the page behind the open drawer and closes it on Escape.
  useModalBehaviour(isPhone && mobileNavOpen, () => setMobileNavOpen(false))

  // The desktop choice between the full menu and the icon rail. The phone
  // drawer always shows the full menu.
  const [collapsedPref, setCollapsedPref] = useState<boolean>(() => {
    try { return localStorage.getItem('sidebar-collapsed') === '1' } catch { return false }
  })
  const collapsed = !isPhone && collapsedPref

  const toggleCollapsed = () => setCollapsedPref(prev => {
    const next = !prev
    try { localStorage.setItem('sidebar-collapsed', next ? '1' : '0') } catch { /* ignore */ }
    return next
  })

  const notificationsBadge = unreadCount

  return (
    <div className="flex min-h-screen">
      {/* Phone: dims the page behind the open menu; a tap closes it. */}
      {isPhone && mobileNavOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 backdrop-blur-[2px] animate-fade-in md:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        id="app-sidebar"
        aria-label="Main menu"
        className={cn(
          "fixed h-full border-r border-primary-light bg-primary text-gray-100 transition-[width,transform] duration-300",
          // Above the phone backdrop; the desktop rail keeps its old layer.
          isPhone ? "z-40" : "z-30",
          collapsed ? "w-[4.5rem]" : "w-64 max-w-[85vw]",
          // Off-screen on a phone until the menu button opens it.
          isPhone && !mobileNavOpen ? "-translate-x-full" : "translate-x-0"
        )}
      >
        {/* Collapse toggle (desktop) */}
        <button
          onClick={toggleCollapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="hidden md:flex absolute -right-3 top-7 z-40 h-6 w-6 items-center justify-center rounded-full bg-primary border border-primary-light text-gray-100 hover:text-white hover:bg-primary-light shadow-md transition-colors"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>

        {/* Close (phone) */}
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close menu"
          className="md:hidden absolute right-2 top-4 z-40 h-10 w-10 flex items-center justify-center rounded-lg text-gray-100 hover:bg-primary-light"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex flex-col h-full py-6">
          {/* Logo/Brand */}
          <div className={cn("mb-6", collapsed ? "px-2" : "px-4", isPhone && "pr-14")}>
            <Link to="/app" className="block hover:opacity-90 transition-opacity">
              {collapsed
                ? <Logo variant="icon" showText={false} />
                : <Logo variant="compact" showText={true} className="text-white" />}
            </Link>
          </div>

          {/* User Info — also the way to the profile page */}
          <div className={cn("mb-4", collapsed ? "px-2" : "px-4")}>
            <Link
              to={profileHref}
              title={collapsed ? `${user?.firstName} ${user?.lastName} — ${getRoleDisplayName(user?.role)}` : 'Your profile'}
              className={cn(
                "block rounded-xl transition-colors",
                isHrefActive(profileHref) ? "bg-primary-light" : "bg-white/10 hover:bg-white/15",
                collapsed ? "p-2" : "p-3"
              )}
            >
              <div className={cn("flex items-center", collapsed ? "justify-center" : "gap-3")}>
                <div className="h-9 w-9 bg-white/20 rounded-full flex items-center justify-center shrink-0">
                  <span className="text-sm font-semibold text-white">
                    {user?.firstName?.charAt(0)}{user?.lastName?.charAt(0)}
                  </span>
                </div>
                {!collapsed && (
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-white truncate">{user?.firstName} {user?.lastName}</p>
                    <p className="text-[11px] text-gray-400">{getRoleDisplayName(user?.role)}</p>
                  </div>
                )}
              </div>
            </Link>
          </div>

          {/* Navigation */}
          <nav className="flex-1 min-h-0 px-3 flex flex-col gap-0.5 overflow-y-auto scrollbar-none">
            {navigation.map((item: any) => {
              const Icon = item.icon

              // A section: a header that opens its items in place.
              if (item.children && Array.isArray(item.children)) {
                const anyChildActive = item.children.some((c: any) => isPathActive(c.href))
                const isOpen = sectionIsOpen(item)
                const sectionBadge = item.children.reduce((sum: number, c: any) => sum + badgeFor(c.href), 0)

                return (
                  <div key={item.name}>
                    <button
                      onClick={() => {
                        if (collapsed) {
                          toggleCollapsed()
                          setOpenSection(item.name)
                        } else {
                          toggleSection(item)
                        }
                      }}
                      title={collapsed ? item.name : undefined}
                      className={cn(
                        "w-full flex items-center gap-3 py-2.5 rounded-lg text-[14px] font-medium transition-all duration-200",
                        collapsed ? "px-0 justify-center relative" : "px-3",
                        "outline-none focus-visible:ring-0 focus-visible:ring-offset-0",
                        "focus-visible:bg-primary-light focus-visible:text-white",
                        anyChildActive && (collapsed || !isOpen)
                          ? "bg-primary-light text-white shadow-sm"
                          : anyChildActive
                            ? "text-white"
                            : "text-gray-100/80 hover:bg-primary-light hover:text-white active:bg-primary-light",
                      )}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" />
                      {!collapsed && <span className="flex-1 text-left">{item.name}</span>}
                      {/* A closed section still shows that work is waiting inside it. */}
                      {(collapsed || !isOpen) && <NavBadge count={sectionBadge} collapsed={collapsed} />}
                      {!collapsed && (
                        <ChevronDown className={cn("h-4 w-4 transition-transform", isOpen ? "rotate-180" : "rotate-0")} />
                      )}
                    </button>

                    {isOpen && !collapsed && (
                      <div className="mt-0.5 mb-1 ml-[1.15rem] pl-3 border-l border-white/15 flex flex-col gap-0.5">
                        {item.children.map((child: any) => {
                          const ChildIcon = child.icon || Users
                          const childActive = isHrefActive(child.href)
                          return (
                            <Link
                              key={child.name}
                              to={child.href}
                              className={cn(
                                "flex items-center gap-2 px-3 py-2 max-md:py-2.5 rounded-lg text-[13px] font-medium",
                                childActive
                                  ? "bg-primary-light text-white shadow-sm"
                                  : "text-gray-100/80 hover:bg-primary-light hover:text-white"
                              )}
                            >
                              <ChildIcon className="h-[14px] w-[14px] shrink-0 opacity-80" />
                              <span className="flex-1">{child.name}</span>
                              <NavBadge count={badgeFor(child.href)} />
                            </Link>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              }

              const isActive = isHrefActive(item.href)

              return (
                <Link
                  key={item.name}
                  to={item.href}
                  title={collapsed ? item.name : undefined}
                  className={cn(
                    "flex items-center gap-3 py-2.5 rounded-lg text-[14px] font-medium transition-all duration-200",
                    collapsed ? "px-0 justify-center relative" : "px-3",
                    "outline-none focus-visible:ring-0 focus-visible:ring-offset-0",
                    "focus-visible:bg-primary-light focus-visible:text-white",
                    isActive
                      ? "bg-primary-light text-white shadow-sm"
                      : "text-gray-100/80 hover:bg-primary-light hover:text-white active:bg-primary-light",
                  )}
                >
                  <Icon className="h-[18px] w-[18px] shrink-0" />
                  {!collapsed && <span className="flex-1">{item.name}</span>}
                  <NavBadge
                    count={badgeFor(item.href)}
                    collapsed={collapsed}
                    tone={item.href === '/app/notifications' ? 'alert' : 'work'}
                  />
                </Link>
              )
            })}
          </nav>

          {/* Logout Button */}
          <div className={cn("mt-4", collapsed ? "px-2" : "px-3")}>
            <button
              onClick={() => setShowLogoutModal(true)}
              title={collapsed ? "Logout" : undefined}
              className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 bg-red-600 hover:bg-red-700 text-white"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              {!collapsed && <span>Logout</span>}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className={cn(
        "min-h-screen min-w-0 overflow-x-hidden bg-gray-50 px-4 md:px-8 transition-[margin,width] duration-300",
        isPhone
          ? "ml-0 w-full"
          : collapsed ? "ml-[4.5rem] w-[calc(100%-4.5rem)]" : "ml-64 w-[calc(100%-16rem)]"
      )}>
        {/* Phone top bar: the menu, the brand and the way to notifications. */}
        {isPhone && (
          <div className="sticky top-0 z-20 -mx-4 mb-1 flex h-14 items-center justify-between gap-2 border-b border-gray-200 bg-white/95 px-2 backdrop-blur">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open menu"
              aria-controls="app-sidebar"
              aria-expanded={mobileNavOpen}
              className="relative h-11 w-11 flex items-center justify-center rounded-lg text-gray-700 hover:bg-gray-100"
            >
              <Menu className="h-6 w-6" />
              {/* Work waiting anywhere in the menu. */}
              {Object.values(actionCounts).some(n => n > 0) && (
                <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-amber-500" />
              )}
            </button>
            <Link to="/app" className="min-w-0 flex-1 flex justify-center" aria-label="Dashboard">
              <img src="/procureline-logo.png" alt="Procureline" className="h-9 w-auto max-w-full object-contain" />
            </Link>
            <Link
              to="/app/notifications"
              aria-label={notificationsBadge > 0 ? `Notifications, ${notificationsBadge} unread` : 'Notifications'}
              className="relative h-11 w-11 flex items-center justify-center rounded-lg text-gray-700 hover:bg-gray-100"
            >
              <Bell className="h-5 w-5" />
              {notificationsBadge > 0 && (
                <span className="absolute top-1.5 right-1 min-w-[1.1rem] h-[1.1rem] px-1 flex items-center justify-center rounded-full bg-red-500 text-white text-[10px] font-semibold">
                  {notificationsBadge > 99 ? '99+' : notificationsBadge}
                </span>
              )}
            </Link>
          </div>
        )}
        {children}
      </main>
      {showLogoutModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto">
          <div 
            className="fixed inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
            onClick={() => !isLoggingOut && setShowLogoutModal(false)}
          />
          
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="relative w-full max-w-sm bg-white rounded-2xl shadow-2xl transform transition-all">
              <div className="pt-8 pb-4 flex justify-center">
                <div className="p-4 bg-red-100 rounded-full">
                  <AlertTriangle className="h-8 w-8 text-red-600" />
                </div>
              </div>

              <div className="px-6 pb-6 text-center">
                <h3 className="text-xl font-bold text-gray-900 mb-2">
                  {isLoggingOut ? 'Logging out...' : 'Confirm Logout'}
                </h3>
                <p className="text-sm text-gray-500 mb-6">
                  {isLoggingOut 
                    ? 'Please wait while we securely log you out.'
                    : 'Are you sure you want to logout? You will need to sign in again to access the dashboard.'
                  }
                </p>

                {isLoggingOut ? (
                  <div className="flex items-center justify-center gap-3 py-3">
                    <Loader2 className="h-6 w-6 text-red-600 animate-spin" />
                    <span className="text-sm font-medium text-gray-600">Logging out securely...</span>
                  </div>
                ) : (
                  <div className="flex gap-3">
                    <button
                      onClick={() => setShowLogoutModal(false)}
                      className="flex-1 px-4 py-2.5 border border-gray-300 text-gray-700 text-sm font-medium rounded-xl hover:bg-gray-50 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleLogout}
                      className="flex-1 px-4 py-2.5 bg-red-600 text-white text-sm font-medium rounded-xl hover:bg-red-700 transition-colors"
                    >
                      Yes, Logout
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
