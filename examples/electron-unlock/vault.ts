// Stand-in for your encrypted store. In a real app this would decrypt the local
// vault with a key that is only released after verification (see the key-bound
// mode planned for v1.x in ARCHITECTURE.md §9).
let unlocked = false;

export const vault = {
  async unlockWithDeviceKey(): Promise<void> {
    unlocked = true;
  },
  isUnlocked(): boolean {
    return unlocked;
  },
};
