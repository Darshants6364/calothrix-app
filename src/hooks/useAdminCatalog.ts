import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { EXERCISE_LIBRARY, VERIFIED_INDIAN_FOODS } from '../data/catalog.ts';
import {
  getAdminAiUsageTelemetryApi,
  getAdminSystemHealthApi,
  verifyAdminSessionApi,
  type AdminAiTelemetrySummary,
  type AdminSystemHealthPayload,
} from '../services/api/index.ts';
import { fetchAdminDashboardData } from '../services/firestoreService.ts';
import type {
  AiScanLog,
  ExerciseDef,
  FoodItem,
  TrainerLink,
  UserProfile,
} from '../types/calotrix.ts';
import { formatDateInTimeZone } from '../utils/image.ts';

export function useAdminCatalog() {
  const { firebaseUser, isAdmin } = useApp();
  const [loading, setLoading] = useState(true);
  const [serverVerified, setServerVerified] = useState<boolean | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [trainerLinks, setTrainerLinks] = useState<TrainerLink[]>([]);
  const [firestoreFoods, setFirestoreFoods] = useState<FoodItem[]>([]);
  const [firestoreExercises, setFirestoreExercises] = useState<ExerciseDef[]>([]);
  const [aiScans, setAiScans] = useState<AiScanLog[]>([]);
  const [serverTelemetry, setServerTelemetry] = useState<AdminAiTelemetrySummary | null>(null);
  const [systemHealth, setSystemHealth] = useState<AdminSystemHealthPayload | null>(null);

  const [foodQuery, setFoodQuery] = useState('');
  const [foodFilter, setFoodFilter] = useState<'all' | 'verified' | 'unverified'>('all');
  const [exQuery, setExQuery] = useState('');

  const loadAdminData = useCallback(async () => {
    if (!firebaseUser) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const token = await firebaseUser.getIdToken();
      try {
        await verifyAdminSessionApi(token);
        setServerVerified(true);
      } catch {
        setServerVerified(false);
        setLoading(false);
        return;
      }
      const [dataRes, telemetryRes, healthRes] = await Promise.allSettled([
        fetchAdminDashboardData(),
        getAdminAiUsageTelemetryApi(token),
        getAdminSystemHealthApi(token),
      ]);
      if (dataRes.status === 'fulfilled') {
        const data = dataRes.value;
        setUsers(data.users);
        setTrainerLinks(data.trainerLinks);
        setFirestoreFoods(data.foods);
        setFirestoreExercises(data.exercises);
        setAiScans(data.aiScans);
      } else {
        throw dataRes.reason;
      }
      if (telemetryRes.status === 'fulfilled' && telemetryRes.value.ok) {
        setServerTelemetry(telemetryRes.value.telemetry);
      }
      if (healthRes.status === 'fulfilled' && healthRes.value.ok) {
        setSystemHealth(healthRes.value);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load admin workspace.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    if (isAdmin && firebaseUser) {
      loadAdminData();
    } else {
      setLoading(false);
    }
  }, [isAdmin, firebaseUser?.uid, loadAdminData]);

  const mergedFoods = useMemo(() => {
    const map = new Map<string, FoodItem>();
    VERIFIED_INDIAN_FOODS.forEach((f) => map.set(f.id, f));
    firestoreFoods.forEach((f) => map.set(f.id, f));
    return Array.from(map.values());
  }, [firestoreFoods]);

  const mergedExercises = useMemo(() => {
    const map = new Map<string, ExerciseDef>();
    EXERCISE_LIBRARY.forEach((e) => map.set(e.id, e));
    firestoreExercises.forEach((e) => map.set(e.id, e));
    return Array.from(map.values());
  }, [firestoreExercises]);

  const verifiedFoodCount = useMemo(
    () => mergedFoods.filter((f) => f.verified === true).length,
    [mergedFoods]
  );
  const unverifiedFoodCount = mergedFoods.length - verifiedFoodCount;

  const filteredFoods = useMemo(() => {
    const q = foodQuery.trim().toLowerCase();
    return mergedFoods.filter((f) => {
      if (foodFilter === 'verified' && !f.verified) return false;
      if (foodFilter === 'unverified' && f.verified) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        (f.category || '').toLowerCase().includes(q) ||
        (f.brand || '').toLowerCase().includes(q)
      );
    });
  }, [mergedFoods, foodFilter, foodQuery]);

  const filteredExercises = useMemo(() => {
    const q = exQuery.trim().toLowerCase();
    return mergedExercises.filter((e) => {
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        (e.aliases || []).some((al) => al.toLowerCase().includes(q)) ||
        (e.category || '').toLowerCase().includes(q) ||
        e.muscleGroup.toLowerCase().includes(q) ||
        (e.primaryMuscle || '').toLowerCase().includes(q) ||
        e.equipment.toLowerCase().includes(q) ||
        (e.clipId || '').toLowerCase().includes(q) ||
        (e.verificationStatus || '').toLowerCase().includes(q) ||
        e.targetMuscles.some((m) => m.toLowerCase().includes(q))
      );
    });
  }, [mergedExercises, exQuery]);

  const trainersSummary = useMemo(() => {
    const activeClientCounts = new Map<string, number>();
    const totalClientCounts = new Map<string, number>();
    trainerLinks.forEach((l) => {
      totalClientCounts.set(l.trainerId, (totalClientCounts.get(l.trainerId) || 0) + 1);
      if (l.status === 'active') {
        activeClientCounts.set(l.trainerId, (activeClientCounts.get(l.trainerId) || 0) + 1);
      }
    });
    return users
      .filter(
        (u) =>
          u.role === 'trainer' ||
          u.role === 'both' ||
          u.activeMode === 'trainer' ||
          totalClientCounts.has(u.uid)
      )
      .map((u) => ({
        uid: u.uid,
        displayName: u.displayName,
        referralCode: u.referralCode || '—',
        activeClients: activeClientCounts.get(u.uid) || 0,
        totalClients: totalClientCounts.get(u.uid) || 0,
      }))
      .sort((a, b) => b.activeClients - a.activeClients);
  }, [users, trainerLinks]);

  const aiUsagePerUserDay = useMemo(() => {
    const userMap = new Map(users.map((u) => [u.uid, u.displayName]));
    const buckets = new Map<
      string,
      {
        key: string;
        date: string;
        userId: string;
        displayName: string;
        scans: number;
        tokens: number;
        costUsd: number;
        costInr: number;
      }
    >();

    aiScans.forEach((scan) => {
      const ts = scan.createdAt as { seconds?: number } | Date | undefined;
      const dt =
        ts && typeof (ts as { seconds?: number }).seconds === 'number'
          ? new Date((ts as { seconds: number }).seconds * 1000)
          : ts instanceof Date
            ? ts
            : new Date();
      const date = formatDateInTimeZone(dt, 'Asia/Kolkata');
      const key = `${date}_${scan.userId}`;
      const existing = buckets.get(key) || {
        key,
        date,
        userId: scan.userId,
        displayName: userMap.get(scan.userId) || scan.userId,
        scans: 0,
        tokens: 0,
        costUsd: 0,
        costInr: 0,
      };
      existing.scans += 1;
      existing.tokens += (scan.promptTokens || 0) + (scan.outputTokens || 0);
      existing.costUsd += Number(scan.estimatedCostUsd || 0);
      existing.costInr += Number(scan.estimatedCostInr || 0);
      buckets.set(key, existing);
    });

    return Array.from(buckets.values()).sort(
      (a, b) => b.date.localeCompare(a.date) || b.costInr - a.costInr
    );
  }, [aiScans, users]);

  const unmatchedReport = useMemo(() => {
    const freq = new Map<string, { name: string; count: number; lastDate: string }>();
    aiScans.forEach((scan) => {
      const ts = scan.createdAt as { seconds?: number } | Date | undefined;
      const dt =
        ts && typeof (ts as { seconds?: number }).seconds === 'number'
          ? new Date((ts as { seconds: number }).seconds * 1000)
          : new Date();
      const date = formatDateInTimeZone(dt, 'Asia/Kolkata');
      (scan.unmatchedFoods || []).forEach((raw) => {
        const clean = raw.trim();
        if (!clean) return;
        const k = clean.toLowerCase();
        const prev = freq.get(k);
        if (!prev) {
          freq.set(k, { name: clean, count: 1, lastDate: date });
        } else {
          prev.count += 1;
          if (date > prev.lastDate) prev.lastDate = date;
        }
      });
    });
    return Array.from(freq.values()).sort((a, b) => b.count - a.count);
  }, [aiScans]);

  return {
    loading,
    serverVerified,
    errorMsg,
    loadAdminData,
    users,
    aiScans,
    mergedFoods,
    mergedExercises,
    verifiedFoodCount,
    unverifiedFoodCount,
    foodQuery,
    setFoodQuery,
    foodFilter,
    setFoodFilter,
    filteredFoods,
    exQuery,
    setExQuery,
    filteredExercises,
    trainersSummary,
    aiUsagePerUserDay,
    unmatchedReport,
    serverTelemetry,
    systemHealth,
  };
}
