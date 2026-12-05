import { useEffect, useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import { api, clearTodayCache, onUnauthorized, OfflineError } from "./api.ts";
import { resyncPush } from "./push.ts";
import { ToastProvider } from "./toast.tsx";
import { LoginPage } from "./pages/Login.tsx";
import { TodayPage } from "./pages/Today.tsx";
import { PlantsPage } from "./pages/Plants.tsx";
import { PlantDetailPage } from "./pages/PlantDetail.tsx";
import { PlantFormPage } from "./pages/PlantForm.tsx";
import { SettingsPage } from "./pages/Settings.tsx";

type AuthState = "checking" | "in" | "out" | "offline";

export function App() {
  const [auth, setAuth] = useState<AuthState>("checking");

  useEffect(() => {
    api
      .session()
      .then(() => {
        setAuth("in");
        void resyncPush();
      })
      .catch((e) => setAuth(e instanceof OfflineError ? "offline" : "out"));
    return onUnauthorized(() => {
      clearTodayCache();
      setAuth("out");
    });
  }, []);

  if (auth === "checking") return <div className="splash" aria-busy="true" />;
  if (auth === "out") return <LoginPage onLogin={() => setAuth("in")} />;

  return (
    <ToastProvider>
      <div className="app">
        <main className="content">
          <Switch>
            <Route path="/" component={TodayPage} />
            <Route path="/pflanzen" component={PlantsPage} />
            <Route path="/pflanzen/neu">{() => <PlantFormPage />}</Route>
            <Route path="/pflanzen/:id/bearbeiten">{(p) => <PlantFormPage id={Number(p.id)} />}</Route>
            <Route path="/pflanzen/:id">{(p) => <PlantDetailPage id={Number(p.id)} />}</Route>
            <Route path="/einstellungen" component={SettingsPage} />
            <Route>
              <div className="page">
                <h1>Nicht gefunden</h1>
                <Link href="/">Zur Heute-Liste</Link>
              </div>
            </Route>
          </Switch>
        </main>
        <TabBar />
      </div>
    </ToastProvider>
  );
}

function TabBar() {
  const [loc] = useLocation();
  const tab = (href: string, label: string, icon: string, active: boolean) => (
    <Link href={href} className={`tab${active ? " active" : ""}`} aria-current={active ? "page" : undefined}>
      <span className="tab-icon" aria-hidden>
        {icon}
      </span>
      <span>{label}</span>
    </Link>
  );
  return (
    <nav className="tabbar" aria-label="Hauptnavigation">
      {tab("/", "Heute", "☀️", loc === "/")}
      {tab("/pflanzen", "Pflanzen", "🪴", loc.startsWith("/pflanzen"))}
      {tab("/einstellungen", "Einstellungen", "⚙️", loc === "/einstellungen")}
    </nav>
  );
}
