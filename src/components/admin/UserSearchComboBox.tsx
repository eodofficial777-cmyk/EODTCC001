
'use client';

import * as React from 'react';
import { Check, ChevronsUpDown, Loader2 } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { getUsersPaginated } from '@/app/actions/get-admin-data-paginated';
import type { User } from '@/lib/types';

interface UserSearchComboBoxProps {
  selectedUserId: string;
  onSelect: (userId: string, userName: string) => void;
}

export function UserSearchComboBox({ selectedUserId, onSelect }: UserSearchComboBoxProps) {
  const [open, setOpen] = React.useState(false);
  const [searchTerm, setSearchTerm] = React.useState('');
  const [isLoading, setIsLoading] = React.useState(false);
  const [options, setOptions] = React.useState<User[]>([]);
  const [selectedUser, setSelectedUser] = React.useState<User | null>(null);

  React.useEffect(() => {
    if (!selectedUserId) {
        setSelectedUser(null);
        return;
    }
    // If a user is already selected, we don't need to re-fetch their details
    // unless the combobox is opened to search for a new one.
  }, [selectedUserId]);


  const fetchUsers = React.useCallback(async (search: string) => {
    if (search.length < 2) {
        setOptions([]);
        return;
    }
    setIsLoading(true);
    const { users, error } = await getUsersPaginated({ searchTerm: search, limit: 10 });
    if (error) {
      // Handle error appropriately, maybe a toast
      console.error(error);
      setOptions([]);
    } else {
      setOptions(users);
    }
    setIsLoading(false);
  }, []);

  React.useEffect(() => {
    const debounce = setTimeout(() => {
        if(open) {
            fetchUsers(searchTerm);
        }
    }, 300);

    return () => clearTimeout(debounce);
  }, [searchTerm, fetchUsers, open]);

  const handleSelect = (user: User) => {
    onSelect(user.id, user.roleName);
    setSelectedUser(user);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between"
        >
          {selectedUser
            ? selectedUser.roleName
            : '選擇一位玩家...'}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0">
        <Command shouldFilter={false}>
          <CommandInput 
            placeholder="搜尋玩家名稱..."
            value={searchTerm}
            onValueChange={setSearchTerm}
          />
          <CommandList>
             {isLoading && (
                 <div className="p-4 text-center text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin mx-auto" />
                 </div>
             )}
            <CommandEmpty>{!isLoading && searchTerm.length > 1 && '找不到玩家'}</CommandEmpty>
            <CommandGroup>
              {options.map((user) => (
                <CommandItem
                  key={user.id}
                  value={user.id}
                  onSelect={() => handleSelect(user)}
                >
                  <Check
                    className={cn(
                      'mr-2 h-4 w-4',
                      selectedUserId === user.id ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                  {user.roleName}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
