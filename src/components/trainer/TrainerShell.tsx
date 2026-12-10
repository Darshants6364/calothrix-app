import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext.tsx';
import { AppView } from '../../types/calotrix.ts';
import { Avatar, CalotrixLogo, Icon, NotificationBellButton } from '../shared/CommonUI.tsx';

export const TrainerShell: React.FC<{
  activeView: AppView;
  title: string;
  children: React.ReactNode;
}> = ({ activeView, title, children }) => {
  const {
    profile,
    chatThreads,
    trainerClientLinks,
    allExercises,
    recipes,
    workoutPlans,
    dietPlans,
    setCurrentView,
    setSelectedClientLink,
    setSelectedRecipe,
    setSelectedExercise,
    switchWorkspaceMode,
    showToast,
  } = useApp();

  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const unreadMessages = useMemo(
    () => chatThreads.reduce((s, t) => s + (t.unreadForTrainer || 0), 0),
    [chatThreads]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setNewMenuOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const navItems: Array<{ view: AppView; label: string; icon: string; badge?: number }> = [
    { view: 'trainer_today', label: 'Today', icon: 'today' },
    { view: 'trainer_clients', label: 'Clients', icon: 'groups' },
    { view: 'trainer_copilot', label: 'AI Copilot', icon: 'smart_toy' },
    { view: 'trainer_workout_builder', label: 'Workout builder', icon: 'fitness_center' },
    { view: 'trainer_diet_builder', label: 'Diet builder', icon: 'restaurant_menu' },
    { view: 'trainer_templates', label: 'Templates', icon: 'folder_copy' },
    { view: 'trainer_recipes', label: 'Recipes', icon: 'menu_book' },
    { view: 'trainer_import_plan', label: 'Import AI plan', icon: 'auto_awesome' },
    { view: 'trainer_messages', label: 'Messages', icon: 'forum', badge: unreadMessages },
    { view: 'trainer_earnings', label: 'Earnings', icon: 'payments' },
    { view: 'trainer_settings', label: 'Settings', icon: 'settings' },
  ];

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return { clients: [], recipes: [], exercises: [], templates: [] };
    return {
      clients: trainerClientLinks.filter((c) => c.clientName.toLowerCase().includes(q)).slice(0, 4),
      recipes: recipes.filter((r) => r.title.toLowerCase().includes(q)).slice(0, 4),
      exercises: allExercises.filter((e) => e.name.toLowerCase().includes(q)).slice(0, 4),
      templates: [...workoutPlans, ...dietPlans]
        .filter((p) => p.isTemplate && p.title.toLowerCase().includes(q))
        .slice(0, 4),
    };
  }, [searchQuery, trainerClientLinks, recipes, allExercises, workoutPlans, dietPlans]);

  const copyReferralCode = async () => {
    if (!profile?.referralCode) return;
    await navigator.clipboard.writeText(profile.referralCode).catch(() => {});
    showToast(`Copied trainer code: ${profile.referralCode}`, 'success');
  };

  return (
    <div className="min-h-screen w-full bg-light-background dark:bg-dark-background text-light-text dark:text-dark-text flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex w-[240px] shrink-0 flex-col justify-between bg-light-surface dark:bg-dark-surface border-r border-light-border dark:border-dark-border p-4 sticky top-0 h-screen">
        <div className="flex flex-col gap-5 overflow-y-auto">
          <div className="flex flex-col gap-1 px-1">
            <CalotrixLogo variant="lockup" className="h-6 self-start" />
            <p className="text-label-sm text-light-text-secondary dark:text-dark-text-secondary pl-1">Trainer Studio</p>
          </div>

          <nav className="flex flex-col gap-1" aria-label="Trainer navigation">
            {navItems.map((it) => {
              const isActive =
                activeView === it.view ||
                (it.view === 'trainer_clients' && activeView === 'trainer_client_detail') ||
                (it.view === 'trainer_import_plan' && activeView === 'trainer_import_review');
              return (
                <button
                  key={it.view}
                  type="button"
                  onClick={() => setCurrentView(it.view)}
                  className={`w-full px-3 py-2.5 rounded-md flex items-center justify-between gap-2 text-label-md font-medium transition-colors ${
                    isActive
                      ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold'
                      : 'hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised text-light-text dark:text-dark-text'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon name={it.icon} className="text-[20px]" filled={isActive} />
                    <span>{it.label}</span>
                  </span>
                  {it.badge && it.badge > 0 ? (
                    <span className="px-2 py-0.5 rounded-sm bg-light-error dark:bg-dark-error text-white text-label-sm tabular-nums">
                      {it.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Coach Card */}
        <div className="pt-4 border-t border-light-border dark:border-dark-border flex flex-col gap-2.5">
          <div className="flex items-center gap-2.5">
            <Avatar name={profile?.displayName || 'Coach'} photoUrl={profile?.photoUrl} sizeClass="w-10 h-10" />
            <div className="min-w-0">
              <p className="text-label-md font-semibold truncate">{profile?.displayName}</p>
              <button
                type="button"
                onClick={copyReferralCode}
                className="text-label-sm text-light-primary-text dark:text-dark-primary-text font-semibold truncate"
              >
                Code: {profile?.referralCode || 'COACH'}
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => switchWorkspaceMode('client')}
            className="w-full min-h-[36px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-sm font-medium inline-flex items-center justify-center gap-1.5"
          >
            <Icon name="swap_horiz" className="text-[16px]" />
            <span>Switch to user mode</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header */}
        <header className="sticky top-0 z-20 bg-light-surface/95 dark:bg-dark-surface/95 backdrop-blur-md border-b border-light-border dark:border-dark-border px-4 lg:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden w-11 h-11 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border flex items-center justify-center shrink-0"
            >
              <Icon name="menu" />
            </button>
            <CalotrixLogo variant="icon" className="w-8 h-8 lg:hidden shrink-0" />
            <h1 className="font-headline text-headline-lg truncate">{title}</h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <NotificationBellButton settingsView="trainer_settings" />

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="hidden sm:flex items-center gap-2 min-w-[210px] px-3 py-2 rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md text-light-text-secondary dark:text-dark-text-secondary justify-between"
            >
              <span className="inline-flex items-center gap-1.5">
                <Icon name="search" className="text-[18px]" />
                <span>Quick search...</span>
              </span>
              <kbd className="text-label-sm px-1.5 py-0.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border">
                Ctrl K
              </kbd>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNewMenuOpen((v) => !v)}
                className="min-h-[44px] px-3.5 rounded-md bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary text-label-md font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Icon name="add" className="text-[18px]" />
                <span>New</span>
              </button>

              {newMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border shadow-xl py-1.5 z-40">
                  {[
                    { view: 'trainer_copilot' as AppView, label: 'Open AI Copilot', icon: 'smart_toy' },
                    { view: 'trainer_workout_builder' as AppView, label: 'New workout plan', icon: 'fitness_center' },
                    { view: 'trainer_diet_builder' as AppView, label: 'New diet plan', icon: 'restaurant_menu' },
                    { view: 'trainer_import_plan' as AppView, label: 'Import plan with AI', icon: 'auto_awesome' },
                    { view: 'trainer_recipes' as AppView, label: 'New recipe', icon: 'menu_book' },
                    { view: 'trainer_invite_client' as AppView, label: 'Invite client', icon: 'person_add' },
                  ].map((item) => (
                    <button
                      key={item.view}
                      type="button"
                      onClick={() => {
                        setNewMenuOpen(false);
                        setCurrentView(item.view);
                      }}
                      className="w-full px-3.5 py-2.5 text-left text-label-md hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised flex items-center gap-2.5"
                    >
                      <Icon name={item.icon} className="text-[18px]" />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 pb-20 lg:pb-8">{children}</main>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 lg:hidden flex"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <div className="w-72 bg-light-surface dark:bg-dark-surface h-full p-4 flex flex-col justify-between overflow-y-auto">
            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <CalotrixLogo variant="lockup" className="h-6" />
                <button
                  type="button"
                  aria-label="Close navigation menu"
                  onClick={() => setMobileMenuOpen(false)}
                  className="w-11 h-11 rounded-md flex items-center justify-center"
                >
                  <Icon name="close" />
                </button>
              </div>
              <div className="flex flex-col gap-1">
                {navItems.map((it) => {
                  const isActive =
                    activeView === it.view ||
                    (it.view === 'trainer_clients' && activeView === 'trainer_client_detail') ||
                    (it.view === 'trainer_import_plan' && activeView === 'trainer_import_review');
                  return (
                    <button
                      key={it.view}
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setCurrentView(it.view);
                      }}
                      className={`min-h-[44px] px-3 py-2.5 rounded-md flex items-center justify-between gap-2.5 text-label-md font-medium ${
                        isActive
                          ? 'bg-light-primary dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary font-semibold'
                          : 'hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon name={it.icon} className="text-[20px]" filled={isActive} />
                        <span>{it.label}</span>
                      </span>
                      {it.badge && it.badge > 0 ? (
                        <span className="px-2 py-0.5 rounded-sm bg-light-error dark:bg-dark-error text-white text-label-sm tabular-nums">
                          {it.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                switchWorkspaceMode('client');
              }}
              className="min-h-[42px] rounded-md bg-light-surface-raised dark:bg-dark-surface-raised border border-light-border dark:border-dark-border text-label-md font-medium"
            >
              Switch to user mode
            </button>
          </div>
        </div>
      )}

      {/* Ctrl+K Search Modal */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center pt-20 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSearchOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-xl bg-light-surface dark:bg-dark-surface border border-light-border dark:border-dark-border shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-light-border dark:border-dark-border">
              <Icon name="search" className="text-light-text-secondary dark:text-dark-text-secondary" />
              <input
                autoFocus
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search clients, recipes, exercises, templates..."
                className="flex-1 bg-transparent text-body-md focus:outline-none"
              />
              <button type="button" onClick={() => setSearchOpen(false)}>
                <Icon name="close" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-3 flex flex-col gap-2">
              {!searchQuery.trim() ? (
                <p className="text-label-md text-light-text-secondary dark:text-dark-text-secondary p-3 text-center">
                  Type to jump directly to a client, template, recipe, or exercise.
                </p>
              ) : (
                <>
                  {searchResults.clients.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedClientLink(c);
                        setSearchOpen(false);
                        setCurrentView('trainer_client_detail');
                      }}
                      className="p-2.5 rounded-md hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised flex items-center justify-between text-left"
                    >
                      <span>Client: {c.clientName}</span>
                      <Icon name="chevron_right" />
                    </button>
                  ))}
                  {searchResults.recipes.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setSelectedRecipe(r);
                        setSearchOpen(false);
                        setCurrentView('trainer_recipes');
                      }}
                      className="p-2.5 rounded-md hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised flex items-center justify-between text-left"
                    >
                      <span>Recipe: {r.title}</span>
                      <Icon name="chevron_right" />
                    </button>
                  ))}
                  {searchResults.exercises.map((e) => (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => {
                        setSelectedExercise(e);
                        setSearchOpen(false);
                        setCurrentView('trainer_workout_builder');
                      }}
                      className="p-2.5 rounded-md hover:bg-light-surface-raised dark:hover:bg-dark-surface-raised flex items-center justify-between text-left"
                    >
                      <span>Exercise: {e.name}</span>
                      <Icon name="chevron_right" />
                    </button>
                  ))}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
