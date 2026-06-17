

// New Unified Combat Effect System
export type CombatEffectType = 'HEAL' | 'COST' | 'ATK_BUFF' | 'ATK_DEBUFF' | 'DEF_BUFF' | 'DEF_DEBUFF' | 'DIRECT_DMG' | 'CHANCE_DMG';

export interface CombatEffect {
  effectType: CombatEffectType;
  value: number; // For multipliers, 0.5 means 50%. For flat values, it's the amount.
  probability?: number; // For CHANCE_DMG
  duration?: number; // For buffs/debuffs
}

export interface AttributeEffect {
  attribute: 'hp' | 'atk' | 'def';
  operator: '+' | '*' | 'd';
  value: number | string;
};

// New Type for Global Achievement Stats
export type StatKey = 'task_submitted_count' | 'honor_points' | 'currency_accumulated' | 'combat_participation_count' | 'combat_action_count' | 'combat_death_count' | 'task_type_main_count' | 'task_type_side_count' | 'task_type_special_count' | 'task_type_general_count' | 'combat_total_damage' | 'item_usage_count' | 'item_zero_damage_count' | 'skill_usage_count' | 'combat_naked_damage' | 'owned_special_item_count';

export interface User {
  id: string;
  characterId?: number; // New sequential ID
  roleName: string;
  plurkInfo: string;
  characterSheetUrl: string;
  avatarUrl: string;
  registrationDate: string;
  approved: boolean;
  factionId: string;
  raceId: string;
  honorPoints: number;
  currency: number;
  totalCurrencyEarned?: number;
  titles: string[];
  equipment: string[];
  items: string[];
  tasks: { taskId: string, taskTypeId: string }[];
  submittedMainQuest: boolean;
  attributes: {
    hp: number;
    atk: number;
    def: number;
  };
  participatedBattleIds?: string[];
  isAdmin?: boolean;
  stats?: {
      item_usage_count?: { [itemId: string]: number };
      item_zero_damage_count?: { [itemId: string]: number };
      skill_usage_count?: { [skillId: string]: number };
      combat_participation_count?: number;
      combat_action_count?: number;
      combat_death_count?: number;
      task_submitted_count?: number;
      task_type_main_count?: number;
      task_type_side_count?: number;
      task_type_special_count?: number;
      task_type_general_count?: number;
      combat_total_damage?: number;
      combat_naked_damage?: number;
      currency_accumulated?: number;
      [key: string]: any;
  };
  hiddenCounters?: Record<string, number>;
  lastParticipatedBattleId?: string;
  lastBattleActionTime?: any; // Firestore Timestamp
  battleLock?: string; // ID of the battle the user is locked into
  customSkillNames?: Record<string, string>;
  customItemNotes?: Record<string, string>;
}

export interface Task {
  id: string;
  userId: string;
  userName: string;
  userFactionId: string;
  taskTypeId: string;
  title: string;
  submissionUrl: string;
  honorPointsAwarded: number;
  currencyAwarded: number;
  submissionDate: any; // Firestore Timestamp
  status: 'pending' | 'approved' | 'rejected' | 'revoked';
  factionContribution?: 'yelu' | 'association' | 'none';
  scoreContributionTo?: 'yelu' | 'association' | null;
  adminComment?: string;
  revokedAt?: any;
  rejectedAt?: any;
}

export interface TaskType {
  id: string;
  name: string;
  category: 'main' | 'side' | 'special' | 'general';
  description: string;
  honorPoints: number;
  currency: number;
  titleAwarded?: string;
  itemAwarded?: string;
  itemsAwarded?: string[];
  requiresApproval?: boolean;
  singleSubmission?: boolean;
  exclusiveGroupId?: string;
  hideTitleAward?: boolean;
  hideItemAward?: boolean;
  factionId?: 'yelu' | 'association' | 'wanderer' | 'all';
}

export type TriggeredEffect = {
  trigger: 'on_use';
  probability: number;
  effectType: 'hp_recovery' | 'damage_enemy' | 'atk_buff' | 'def_buff' | 'hp_cost';
  value: number;
  duration?: number;
};


export interface Item {
    id: string;
    name: string;
    description: string;
    effects: (AttributeEffect | CombatEffect)[];
    imageUrl: string;
    price: number;
    itemTypeId: 'equipment' | 'consumable' | 'special' | 'stat_boost';
    factionId: string;
    raceId: string;
    isPublished: boolean;
    isUsable?: boolean;
    secretTrigger?: {
        type: 'usage_count' | 'reveal_message';
        threshold?: number;
        counterKey?: string;
        awardTitleId?: string;
        successMessage?: string;
        consumeOnTrigger?: boolean;
    }
}

export interface CraftRecipe {
    id: string;
    baseItemId: string;
    materialItemId: string;
    resultItemId: string;
    isPublished: boolean;
}

export interface ActivityLog {
  id: string;
  userId: string;
  timestamp: any; // Usually Firestore.Timestamp
  description: string;
  change: string;
}

export interface SkillEffect extends CombatEffect {}

export interface Skill {
    id: string;
    name: string;
    description: string;
    cooldown: number;
    factionId?: string;
    raceId?: string;
    effects: SkillEffect[];
    isHidden?: boolean;
}

export interface Title {
  id: string;
  name: string;
  description: string;
  isHidden: boolean;
  isManual: boolean;
  unlockCondition?: {
    enabled: boolean;
    statKey: StatKey;
    threshold: number;
    itemId?: string;
    skillId?: string;
  }
}

export interface MaintenanceStatus {
  isMaintenance: boolean;
}

export interface RegistrationStatus {
  isOpen: boolean;
}

export interface MonsterPhase {
  hpPercent: number;      // 血量低於此百分比時觸發，例如 50
  multiplier: number;     // 反擊傷害倍率，例如 2
}

export interface MonsterCounterDebuff {
  chance: number;         // 觸發機率 0-100
  debuffType: 'ATK_DEBUFF' | 'DEF_DEBUFF';
  value: number;          // 數值，例如 0.2 = 20%
  duration: number;       // 持續回合數
}

export interface Monster {
  monsterId: string;
  name: string;
  factionId: 'yelu' | 'association' | 'common';
  imageUrl: string;
  hp: number;
  originalHp: number;
  atk: string; // e.g. "20+1D10"

  // === 進階機制（全部選填，不設定就跟普通怪物一樣）===
  // 暴擊
  critChance?: number;        // 暴擊機率 0-100
  critBonus?: number;         // 暴擊加成，例如 0.5 = +50%
  // Debuff 反擊
  counterDebuff?: MonsterCounterDebuff;
  // 累積怒氣
  rageThreshold?: number;     // 集滿幾點觸發，例如 10
  rageMultiplier?: number;    // 觸發時反擊傷害倍率，例如 2
  // HP 多階段（依攻擊前血量，套用符合條件中最低門檻的倍率）
  phases?: MonsterPhase[];
}

export interface ActiveBuff extends CombatEffect {
    turnsLeft: number;
}

export interface Participant {
    hp: number;
    roleName: string;
    factionId: string;
    equippedItems?: string[];
    supportedFaction?: 'yelu' | 'association';
    isEquipmentLocked?: boolean;
}

export interface EndOfBattleRewards {
  honorPoints?: number;
  currency?: number;
  itemId?: string;
  titleId?: string;
  logMessage?: string;
}

export interface CombatEncounter {
    id: string;
    name: string;
    status: 'preparing' | 'active' | 'ended' | 'closed';
    startTime: any; // serverTimestamp
    preparationEndTime: any; // Date
    endTime?: any; // Date
    monsters: Monster[];
    turn: number;
    participants?: {
        [userId: string]: Participant;
    }
    endOfBattleRewards?: EndOfBattleRewards;
}

export interface CombatLog {
  id: string;
  encounterId: string;
  userId: string; // The user who performed the action
  userFaction: string;
  roleName?: string;
  logData: string;
  timestamp: any;
  turn: number;
  type: 'player_attack' | 'monster_attack' | 'skill_used' | 'item_used' | 'system';
  itemId?: string;
  damage?: number;
  userOriginalFaction?: string;
}

export interface AdminNotification {
    id: string;
    type: 'special_item_used';
    userId: string;
    userName: string;
    itemId: string;
    itemName: string;
    timestamp: any; // Firestore.Timestamp
    read: boolean;
}

export interface ArchivedSeason {
  id: string;
  startDate: any; // Timestamp or string
  archivedAt: any; // Timestamp or string
  winner: 'yelu' | 'association' | 'draw';
  yelu: {
    rawScore: number;
    activeCount: number;
    weight: number;
    finalScore: number;
    activePlayers: string[];
    contributingWanderers: string[];
    mvp?: string; 
  };
  association: {
    rawScore: number;
    activeCount: number;
    weight: number;
    finalScore: number;
    activePlayers: string[];
    contributingWanderers: string[];
    mvp?: string;
  };
}


export interface Faction {
    id: string;
    name: string;
    color: string;
}

export interface RtdbParticipant {
  roleName: string;
  factionId: string;
  isLocked: boolean;
  currentHp: number;
  snapshotStats?: {
    maxHp: number;
    atk: number;
    def: number;
    diceAtk: string[];
    diceDef: string[];
    baseAtk: number;
    equipAtk: number;
    baseDef: number;
    equipDef: number;
  };
  buffs: ActiveBuff[];
  cooldowns: Record<string, number>;
}
    
