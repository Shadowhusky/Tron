import React, { createContext, useContext, useState, useEffect } from 'react';
import { STORAGE_KEYS } from '../constants/storage';
import { memory, onElsewhere, storedList } from '../services/memory';

interface HistoryContextType {
    history: string[];
    addToHistory: (command: string) => void;
    clearHistory: () => void;
}

const HistoryContext = createContext<HistoryContextType | null>(null);

export const useHistory = () => {
    const context = useContext(HistoryContext);
    if (!context) throw new Error('useHistory must be used within HistoryProvider');
    return context;
};

export const HistoryProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [history, setHistory] = useState(() => storedList(STORAGE_KEYS.GLOBAL_HISTORY));
    useEffect(() => onElsewhere(STORAGE_KEYS.GLOBAL_HISTORY, () => setHistory(storedList(STORAGE_KEYS.GLOBAL_HISTORY))), []);

    const write = (next: string[]) => {
        memory.set(STORAGE_KEYS.GLOBAL_HISTORY, JSON.stringify(next));
        setHistory(next);
    };

    const addToHistory = (command: string) => {
        const before = storedList(STORAGE_KEYS.GLOBAL_HISTORY);
        if (command.trim() && before.at(-1) !== command) write([...before, command].slice(-1000));
    };

    const clearHistory = () => write([]);

    return (
        <HistoryContext.Provider value={{ history, addToHistory, clearHistory }}>
            {children}
        </HistoryContext.Provider>
    );
};
