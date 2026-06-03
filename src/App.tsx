import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import TopLoader from "@/components/TopLoader";

import Index from "./pages/Index";
import NotFound from "./pages/NotFound";
import Login from "./pages/Login";
import Player from "./pages/Player";
import Payment from "./pages/Payment";
import Profile from "./pages/Profile";
import AdminLogin from "./pages/admin/AdminLogin";
import AdminDashboard from "./pages/admin/Dashboard";
import AdminChannels from "./pages/admin/Channels";
import AdminSlider from "./pages/admin/Slider";
import AdminToken from "./pages/admin/Token";
import AdminUsers from "./pages/admin/Users";
import AdminNotifications from "./pages/admin/Notifications";
import AdminAds from "./pages/admin/Ads";
import AdminPlans from "./pages/admin/Plans";
import AdminSettings from "./pages/admin/Settings";
import AdminPayments from "./pages/admin/Payments";
import About from "./pages/About";
import Notifications from "./pages/Notifications";
import AppDownload from "./pages/AppDownload";
import AdminReferrals from "./pages/admin/Referrals";
import Referral from "./pages/Referral";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <AuthProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <TopLoader />
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/login" element={<Login />} />
            <Route path="/player/:id" element={<Player />} />
            <Route path="/payment" element={<Payment />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/notifications" element={<Notifications />} />
            <Route path="/referral" element={<Referral />} />
            <Route path="/app" element={<AppDownload />} />
            <Route path="/admin/login" element={<AdminLogin />} />
            <Route path="/admin" element={<AdminDashboard />} />
            <Route path="/admin/channels" element={<AdminChannels />} />
            <Route path="/admin/slider" element={<AdminSlider />} />
            <Route path="/admin/token" element={<AdminToken />} />
            <Route path="/admin/users" element={<AdminUsers />} />
            <Route path="/admin/referrals" element={<AdminReferrals />} />
            <Route path="/admin/notifications" element={<AdminNotifications />} />
            <Route path="/admin/ads" element={<AdminAds />} />
            <Route path="/admin/plans" element={<AdminPlans />} />
            <Route path="/admin/settings" element={<AdminSettings />} />
            <Route path="/admin/payments" element={<AdminPayments />} />
            <Route path="/about" element={<About />} />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
