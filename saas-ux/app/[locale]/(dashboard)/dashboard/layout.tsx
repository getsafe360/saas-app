// app/[locale]/(dashboard)/dashboard/layout.tsx  (CLIENT component)
"use client";

import { useState, useEffect } from "react";
import { Link, useRouter } from "@/navigation";
import { usePathname, useParams } from "next/navigation";
import { Settings, Menu, LayoutDashboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslations } from "next-intl";
import { UserGreeting } from "@/components/ui/user-greeting";
import { SignedIn, SignedOut, SignInButton } from "@clerk/nextjs";
import CTA from "@/components/marketing/CTA";
import { SiteSelectorDropdown } from "@/components/dashboard/SiteSelectorDropdown";

export const dynamic = "force-dynamic";

// Site data type
interface SiteData {
  id: string;
  siteUrl: string;
  canonicalHost: string;
  lastScores?: {
    performance?: number;
    security?: number;
    seo?: number;
    accessibility?: number;
    overall?: number;
  };
  lastFaviconUrl?: string;
  lastScreenshotUrl?: string;
  cms?: string | null;
  connectionStatus?: string;
  status?: string;
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const params = useParams();
  const router = useRouter();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [sites, setSites] = useState<SiteData[]>([]);
  const [isLoadingSites, setIsLoadingSites] = useState(true);
  const [planName, setPlanName] = useState<string | undefined>();
  const t = useTranslations("DashboardNav");
  const ts = useTranslations("Nav");

  // Extract current site ID from URL if on a site-specific page
  const currentSiteId = typeof params?.id === 'string' ? params.id : undefined;

  // Fetch user's sites - refetch when pathname changes (e.g., after adding/removing)
  useEffect(() => {
    async function fetchSites() {
      try {
        const response = await fetch('/api/sites');
        if (response.ok) {
          const data = await response.json();
          setSites(data.sites || []);
        }
      } catch (error) {
        console.error('Failed to fetch sites:', error);
      } finally {
        setIsLoadingSites(false);
      }
    }
    fetchSites();
  }, [pathname]);

  // Provision user in DB on first load (idempotent), then fetch plan
  useEffect(() => {
    fetch('/api/auth/sync', { method: 'POST' })
      .catch(() => {})
      .finally(() => {
        fetch('/api/team/tokens')
          .then(r => r.ok ? r.json() : null)
          .then((data: { planName?: string } | null) => { if (data?.planName) setPlanName(data.planName); })
          .catch(() => {});
      });
  }, []);

  // Handle site change from dropdown
  const handleSiteChange = (siteId: string) => {
    router.push(`/dashboard/sites/${siteId}/cockpit`);
  };

  // Static nav items (always visible)
  const staticNavItems = [
    { href: "/dashboard", icon: LayoutDashboard, label: "overview" },
    { href: "/dashboard/settings", icon: Settings, label: "settings" },
  ];

  return (
    <div className="flex flex-col min-h-[calc(100dvh-68px)] max-w-7xl mx-auto w-full">
      {/* Mobile header */}
      <div className="lg:hidden flex items-center justify-between bg-[var(--background-default)] border-b border-[var(--border-default)] p-4 transition-colors duration-300">
        <span className="font-semibold text-lg text-[var(--text-default)]">
          {t("overview")}
        </span>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setIsSidebarOpen(!isSidebarOpen)}
        >
          <Menu className="h-6 w-6" />
          <span className="sr-only">{t("toggleSidebar")}</span>
        </Button>
      </div>

      <div className="flex flex-1 overflow-hidden h-full">
        {/* Sidebar */}
        <aside
          className={`cockpit-sidebar w-64 border-r
            lg:block ${isSidebarOpen ? "block" : "hidden"}
            lg:relative absolute inset-y-0 left-0 z-20 transform transition-transform duration-300 ease-in-out
            lg:translate-x-0 ${
              isSidebarOpen ? "translate-x-0" : "-translate-x-full"
            }
          `}
        >
          {/* User info / branding */}
          <div className="flex items-center gap-3 mb-4 px-3 pt-3">
            <UserGreeting planName={planName} />
          </div>

          {/* Site Selector Dropdown with Category Links */}
          <div className="px-3 mb-4">
            {isLoadingSites ? (
              <div className="h-12 rounded-xl bg-[var(--color-neutral-300)] animate-pulse" />
            ) : (
              <SiteSelectorDropdown
                sites={sites}
                currentSiteId={currentSiteId}
                onSiteChange={handleSiteChange}
              />
            )}
          </div>

          {/* Divider */}
          <div className="mx-3 mb-4 border-t border-[var(--border-default)]" />

          {/* Static Navigation Items */}
          <nav className="px-2 overflow-y-auto">
            <div className="px-2 py-1 text-xs font-medium text-[var(--text-subtle)] uppercase tracking-wider mb-2">
              {t("navigation") || "Navigation"}
            </div>
            {staticNavItems.map((item) => {
              // Check if this is the active route
              const isActive = pathname === item.href ||
                (item.href === "/dashboard" && pathname.endsWith("/dashboard"));

              return (
                <Link key={item.href} href={item.href} passHref>
                  <Button
                    variant="ghost"
                  className={`cockpit-nav-item shadow-none my-1 w-full justify-start gap-3 rounded-xl transition ${
                    isActive ? "cockpit-nav-item--active font-bold" : ""
                  }`}
                    onClick={() => setIsSidebarOpen(false)}
                  >
                    <item.icon className="h-5 w-5" />
                    <span>{t(item.label)}</span>
                  </Button>
                </Link>
              );
            })}
          </nav>
        </aside>

        {/* Main content */}
        <SignedIn>
          <main className="flex-1 overflow-y-auto p-0 lg:p-6 bg-[var(--background-default)] min-h-screen transition-colors">
            {children}
          </main>
        </SignedIn>
        <SignedOut>
          <section className="mb-8 min-w-80">
            <CTA />
            <p className="text-center text-base text-gray-500 dark:text-gray-400">
              {ts("haveAccount")}?{" "}
              {/* Optional: subtle sign-in for returning users */}
              <SignInButton mode="modal">
                <button className="text-sky-600 hover:text-sky-700 underline-offset-2 hover:underline hover:cursor-pointer transition">
                  {ts("signIn")}
                </button>
              </SignInButton>
            </p>
          </section>
        </SignedOut>
      </div>
    </div>
  );
}
