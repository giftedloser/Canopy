import { lazy } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "@/components/layout/app-layout";
import Dashboard from "@/pages/dashboard";

const Users = lazy(() => import("@/pages/users"));
const Computers = lazy(() => import("@/pages/computers"));
const Groups = lazy(() => import("@/pages/groups"));
const Directory = lazy(() => import("@/pages/directory"));
const Reports = lazy(() => import("@/pages/reports"));
const Settings = lazy(() => import("@/pages/settings"));

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/users" element={<Users />} />
        <Route path="/computers" element={<Computers />} />
        <Route path="/groups" element={<Groups />} />
        <Route path="/directory" element={<Directory />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
