import { createContext, useCallback, useContext } from 'react';
import { ScrollView } from 'react-native';
import type { ScrollViewProps, TextInput } from 'react-native';
import { useKeyboardAwareNotes } from '../../../mobile/src/hooks/useKeyboardAwareNotes';

const KeyboardFieldContext = createContext<{
  focus(input: TextInput | null): void;
  blur(input: TextInput | null): void;
  reveal(): void;
  inputStyle: { minHeight: number; maxHeight: number };
} | null>(null);
export const useKeyboardField = () => useContext(KeyboardFieldContext);

export function KeyboardFormScroll({ children, ...props }: ScrollViewProps) {
  const { scrollRef, inputRef: focusedInputRef, onScroll, reveal, inputStyle } = useKeyboardAwareNotes();
  const focus = useCallback((input: TextInput | null) => { focusedInputRef.current = input; reveal(); }, [focusedInputRef, reveal]);
  const blur = useCallback((input: TextInput | null) => { if (focusedInputRef.current === input) focusedInputRef.current = null; }, [focusedInputRef]);
  return <KeyboardFieldContext.Provider value={{ focus, blur, reveal, inputStyle }}>
    <ScrollView {...props} ref={scrollRef} scrollEventThrottle={16}
      onScroll={event => { onScroll(event); props.onScroll?.(event); }}
      onLayout={event => { reveal(); props.onLayout?.(event); }}
      onContentSizeChange={(width, height) => { reveal(); props.onContentSizeChange?.(width, height); }}>
      {children}
    </ScrollView>
  </KeyboardFieldContext.Provider>;
}
