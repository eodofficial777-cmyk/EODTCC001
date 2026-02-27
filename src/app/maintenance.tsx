'use client';

import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Wrench, ShieldAlert } from "lucide-react";
import React from "react";
import { useDoc, useFirestore, useMemoFirebase, useUser } from '@/firebase';
import { doc } from 'firebase/firestore';
import { Skeleton } from "@/components/ui/skeleton";
import type { MaintenanceStatus, User } from "@/lib/types";
import Link from "next/link";

function MaintenanceScreen() {
    return (
        <div className="flex min-h-screen items-center justify-center bg-background p-4">
            <Card className="mx-auto w-full max-w-md text-center">
                <CardHeader>
                    <div className="flex justify-center mb-4">
                        <Wrench className="h-12 w-12 text-primary" />
                    </div>
                    <CardTitle className="font-headline text-2xl">系統維護中</CardTitle>
                    <CardDescription>為了提供更好的服務，EOD 終端機正在進行系統更新與維護。</CardDescription>
                </CardHeader>
                <CardContent>
                    <p className="text-sm text-muted-foreground">
                        我們很快就會回來，請稍後再嘗試登入。
                        <br />
                        感謝您的耐心等候！
                    </p>
                </CardContent>
                <CardFooter>
                    <Button asChild variant="outline" className="w-full">
                        <Link href="/">返回登入頁面</Link>
                    </Button>
                </CardFooter>
            </Card>
        </div>
    );
}

function PendingApprovalScreen() {
    return (
        <div className="flex min-h-screen items-center justify-center bg-background p-4">
            <Card className="mx-auto w-full max-w-md text-center">
                <CardHeader>
                    <div className="flex justify-center mb-4">
                        <ShieldAlert className="h-12 w-12 text-amber-500" />
                    </div>
                    <CardTitle className="font-headline text-2xl">帳號審核中</CardTitle>
                    <CardDescription>您的帳號目前尚未通過管理員審核。</CardDescription>
                </CardHeader>
                <CardContent>
                    <p className="text-sm text-muted-foreground">
                        請耐心等候管理員確認您的註冊資訊。審核通過後，您即可登入並開始遊玩。
                        <br />
                        如有任何疑問，請聯繫官方。
                    </p>
                </CardContent>
                <CardFooter>
                    <Button asChild variant="outline" className="w-full">
                        <Link href="/">返回登入頁面</Link>
                    </Button>
                </CardFooter>
            </Card>
        </div>
    );
}


export default function MaintenanceWrapper({ children }: { children: React.ReactNode }) {
    const firestore = useFirestore();
    const { user, isUserLoading } = useUser();

    const maintenanceDocRef = useMemoFirebase(() => doc(firestore, 'globals', 'maintenance'), [firestore]);
    const { data: maintenanceStatus, isLoading: isMaintenanceLoading } = useDoc<MaintenanceStatus>(maintenanceDocRef);
    
    const userDocRef = useMemoFirebase(() => (user ? doc(firestore, `users/${user.uid}`) : null), [user, firestore]);
    const { data: userData, isLoading: isUserDataLoading } = useDoc<User>(userDocRef);

    // If the user is not logged in, we are not in maintenance mode for them.
    // They should see the login page. The check happens after login.
    if (isUserLoading) {
        return (
             <div className="flex min-h-screen items-center justify-center bg-background p-4">
                 <Skeleton className="w-full max-w-md h-72" />
             </div>
        )
    }

    // After login, we might still be loading user or maintenance data.
    const isLoading = isMaintenanceLoading || isUserDataLoading;
    
    if(isLoading) {
        return (
             <div className="flex min-h-screen items-center justify-center bg-background p-4">
                 <Skeleton className="w-full max-w-md h-72" />
             </div>
        )
    }

    const isMaintenanceMode = maintenanceStatus?.isMaintenance || false;
    const isAdmin = userData?.isAdmin || false;
    const isApproved = userData?.approved || false;

    if (isMaintenanceMode && !isAdmin) {
        return <MaintenanceScreen />;
    }

    // 如果使用者已登入，但帳號未啟用且非管理員，則顯示審核中畫面
    if (user && !isApproved && !isAdmin) {
        return <PendingApprovalScreen />;
    }

    return <>{children}</>;
}
