'use client';

import { useState, useCallback, useEffect } from 'react';
import Image from 'next/image';
import Link from 'next/link';

import { useToast } from '@/hooks/use-toast';
import { getUsersPaginated } from '@/app/actions/get-admin-data-paginated';
import { updateUser } from '@/app/actions/update-user';
import { resetUserPassword } from '@/app/actions/reset-user-password';

import type { User } from '@/lib/types';
import { FACTIONS, RACES } from '@/lib/game-data';

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { RefreshCw, KeyRound, Loader2 } from 'lucide-react';

function PasswordResetDialog({ user, isOpen, onOpenChange }: { user: User, isOpen: boolean, onOpenChange: (open: boolean) => void }) {
    const { toast } = useToast();
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [isSaving, setIsSaving] = useState(false);

    const handleReset = async () => {
        if (newPassword.length < 6) {
            toast({ variant: 'destructive', title: '錯誤', description: '新密碼長度至少需要 6 個字元。' });
            return;
        }
        if (newPassword !== confirmPassword) {
            toast({ variant: 'destructive', title: '錯誤', description: '兩次輸入的密碼不一致。' });
            return;
        }

        setIsSaving(true);
        try {
            const result = await resetUserPassword({ userId: user.id, newPassword });
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: `玩家 ${user.roleName} 的密碼已成功重設。` });
            setNewPassword('');
            setConfirmPassword('');
            onOpenChange(false);
        } catch (error: any) {
            toast({ variant: 'destructive', title: '重設失敗', description: error.message });
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <Dialog open={isOpen} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>重設玩家密碼</DialogTitle>
                    <DialogDescription>正在為玩家「{user.roleName}」設定新密碼。</DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-4">
                    <div className="space-y-2">
                        <Label htmlFor="new-password">新密碼 (至少6個字元)</Label>
                        <Input id="new-password" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="confirm-password">確認新密碼</Label>
                        <Input id="confirm-password" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="ghost" onClick={() => onOpenChange(false)}>取消</Button>
                    <Button onClick={handleReset} disabled={isSaving}>
                        {isSaving ? '處理中...' : '確認重設'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

export default function AccountApproval() {
  const { toast } = useToast();
  const [users, setUsers] = useState<User[]>([]);
  const [isUpdating, setIsUpdating] = useState<Record<string, boolean>>({});
  const [resettingUser, setResettingUser] = useState<User | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [lastUserId, setLastUserId] = useState<string | null>(null);
  
  const fetchUsers = useCallback(async (loadMore = false, cursorId: string | null = null) => {
    if (!loadMore) {
        setIsLoading(true);
        setUsers([]);
        setLastUserId(null);
    } else {
        setIsLoadingMore(true);
    }

    try {
        const result = await getUsersPaginated({ 
            lastVisibleId: loadMore ? cursorId : null, 
            searchTerm 
        });
        if (result.error) throw new Error(result.error);
        
        setUsers(prev => loadMore ? [...prev, ...result.users] : result.users);
        setLastUserId(result.lastDocId);
    } catch(e: any) {
        toast({ variant: 'destructive', title: '讀取使用者失敗', description: e.message });
    } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
    }
  }, [searchTerm, toast]);

  useEffect(() => {
    const handler = setTimeout(() => fetchUsers(false), 500);
    return () => clearTimeout(handler);
  }, [searchTerm, fetchUsers]);

  const handleFieldChange = (userId: string, field: keyof User, value: any) => {
    setUsers((prevUsers) =>
      prevUsers.map((user) =>
        user.id === userId ? { ...user, [field]: value } : user
      )
    );
  };

  const handleUpdateUser = async (userId: string) => {
    const userToUpdate = users.find((user) => user.id === userId);
    if (!userToUpdate) return;

    setIsUpdating((prev) => ({ ...prev, [userId]: true }));
    try {
      await updateUser(userId, {
        approved: userToUpdate.approved,
        factionId: userToUpdate.factionId,
        raceId: userToUpdate.raceId,
        isAdmin: userToUpdate.isAdmin,
      }, true);
      toast({ title: '成功', description: `已更新使用者 ${userToUpdate.roleName} 的資料。` });
    } catch (error: any) {
      toast({ variant: 'destructive', title: '更新失敗', description: error.message });
    } finally {
      setIsUpdating((prev) => ({ ...prev, [userId]: false }));
    }
  };

  return (
    <div>
      <div className="flex justify-between items-center mb-4">
        <div>
          <h3 className="text-lg font-semibold">帳號管理</h3>
          <p className="text-muted-foreground mt-1 text-sm">
            審核新註冊的帳號，或手動修改現有使用者的狀態與資料。
          </p>
        </div>
        <Button onClick={() => fetchUsers(false)} variant="outline" size="icon" disabled={isLoading}>
          <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      <div className="mb-4">
        <Input 
            placeholder="搜尋角色名稱..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
        />
      </div>

      <div className="border rounded-md overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>編號</TableHead>
              <TableHead>大頭貼</TableHead>
              <TableHead>角色名稱</TableHead>
              <TableHead>噗浪</TableHead>
              <TableHead>角色卡</TableHead>
              <TableHead>註冊日期</TableHead>
              <TableHead>狀態</TableHead>
              <TableHead>管理員</TableHead>
              <TableHead>陣營</TableHead>
              <TableHead>種族</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={11}>
                    <Skeleton className="h-10 w-full" />
                  </TableCell>
                </TableRow>
              ))
            ) : users.length === 0 ? (
                <TableRow>
                    <TableCell colSpan={11} className="text-center h-24">找不到符合條件的使用者</TableCell>
                </TableRow>
            ) : (
              users.map((user) => (
                <TableRow key={user.id}>
                  <TableCell>{user.characterId?.toString().padStart(3, '0')}</TableCell>
                  <TableCell>
                    {user.avatarUrl && (
                      <Image 
                        src={user.avatarUrl.trimEnd()}
                        alt={user.roleName}
                        width={40}
                        height={40}
                        className="rounded-full object-cover"
                      />
                    )}
                  </TableCell>
                  <TableCell className="font-medium">{user.roleName}</TableCell>
                  <TableCell>
                    <Link href={user.plurkInfo} target="_blank" className="text-primary hover:underline">
                      前往
                    </Link>
                  </TableCell>
                   <TableCell>
                    <Link href={user.characterSheetUrl} target="_blank" className="text-primary hover:underline">
                      查看
                    </Link>
                  </TableCell>
                  <TableCell>
                     {new Date(user.registrationDate).toLocaleDateString()}
                  </TableCell>
                  <TableCell>
                     <div className="flex items-center gap-2">
                        <Switch
                          checked={user.approved}
                          onCheckedChange={(value) => handleFieldChange(user.id, 'approved', value)}
                          aria-label="啟用帳號"
                        />
                         <span className={user.approved ? 'text-green-500' : 'text-red-500'}>
                             {user.approved ? '已啟用' : '未啟用'}
                         </span>
                     </div>
                  </TableCell>
                  <TableCell>
                    <Switch
                        checked={user.isAdmin}
                        onCheckedChange={(value) => handleFieldChange(user.id, 'isAdmin', value)}
                        aria-label="設為管理員"
                    />
                  </TableCell>
                  <TableCell>
                    <Select
                      value={user.factionId}
                      onValueChange={(value) => handleFieldChange(user.id, 'factionId', value)}
                    >
                      <SelectTrigger className="w-[120px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.values(FACTIONS).map((f) => (
                          <SelectItem key={f.id} value={f.id}>
                            {f.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Select
                      value={user.raceId}
                      onValueChange={(value) => handleFieldChange(user.id, 'raceId', value)}
                    >
                      <SelectTrigger className="w-[120px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {Object.values(RACES).map((r) => (
                          <SelectItem key={r.id} value={r.id}>
                            {r.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="space-y-1">
                    <Button
                      size="sm"
                      onClick={() => handleUpdateUser(user.id)}
                      disabled={isUpdating[user.id]}
                      className="w-full"
                    >
                      {isUpdating[user.id] ? '更新中...' : '更新'}
                    </Button>
                    <Button variant="outline" size="sm" className="w-full" onClick={() => setResettingUser(user)}>
                        <KeyRound className="mr-2 h-4 w-4" />
                        重設密碼
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      {lastUserId && (
        <div className="flex justify-center mt-4">
            <Button onClick={() => fetchUsers(true, lastUserId)} disabled={isLoadingMore}>
                {isLoadingMore ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/> 載入中...</> : '載入更多'}
            </Button>
        </div>
      )}
      {resettingUser && (
            <PasswordResetDialog 
                user={resettingUser}
                isOpen={!!resettingUser}
                onOpenChange={(open) => !open && setResettingUser(null)}
            />
      )}
    </div>
  );
}
