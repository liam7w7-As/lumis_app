import { useReceptionHost, useReceptionStyles } from './ReceptionHost';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { CreateReceptionUser, ReceptionUser, TextSize } from '../lib/types';
import { useReceptionVoice } from '../context/ReceptionVoiceProvider';
import { ReadAloudButton, VoiceSettings, VoiceStatus } from './VoiceControls';
import type { VoiceField } from '../lib/voiceFocus';
import { colors, fonts, layout, shape } from './designTokens';
import { BrandMark, Icon, IconButton, usePressMotion, type IconName } from './LumisPresentation';
import { KeyboardFormScroll, useKeyboardField } from './KeyboardFormScroll';

export { colors };

export type SyncStatus = 'online' | 'offline' | 'syncing' | 'pending';

const roleNames = { admin: 'Administrador', designer: 'Diseñador' } as const;
const sizes: { value: TextSize; label: string; factor: number }[] = [
  { value: 'small', label: 'Pequeño', factor: .9 },
  { value: 'normal', label: 'Normal', factor: 1 },
  { value: 'large', label: 'Grande', factor: 1.12 },
  { value: 'very-large', label: 'Muy grande', factor: 1.24 },
  { value: 'huge', label: 'Enorme', factor: 1.38 },
];
export const factorFor = (size: TextSize) => sizes.find(option => option.value === size)?.factor ?? 1;

export function Page({ children, centered = false }: { children: ReactNode; centered?: boolean }) {
  const styles = useReceptionStyles(baseStyles);
  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <KeyboardFormScroll keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.scroll, centered && styles.centered]}>
          <View style={styles.content}>{children}</View>
        </KeyboardFormScroll>
        <VoiceStatus />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Title({ title, description, scale = 1, onBack, readText }: {
  title: string;
  description?: string;
  scale?: number;
  onBack?: () => void;
  readText?: string;
}) {
  const styles = useReceptionStyles(baseStyles);
  return (
    <View style={styles.heading}>
      <View style={styles.titleRow}>
        {onBack && <IconButton icon="arrow-back" label="Volver" onPress={onBack} />}
        <Text accessibilityRole="header" style={[styles.title, { fontSize: (onBack ? 20 : 23) * scale }, onBack && styles.centerTitle]}>{title}</Text>
        {onBack && <View style={styles.headerSpacer} />}
      </View>
      {description && <Text style={[styles.description, { fontSize: 15 * scale }, onBack && styles.centerTitle]}>{description}</Text>}
      <ReadAloudButton text={readText ?? [title, description].filter(Boolean).join('. ')} scale={scale} />
    </View>
  );
}

export function Button({ label, onPress, busy = false, disabled = false, scale = 1, tone = 'primary', icon }: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
  scale?: number;
  tone?: 'primary' | 'secondary' | 'quiet';
  icon?: IconName;
}) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const primary = tone === 'primary';
  const labelColor = primary ? colors.onAccent : colors.accent;
  const motion = usePressMotion(disabled || busy);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: disabled || busy }}
      disabled={disabled || busy}
      onPress={onPress}
      onPressIn={motion.onPressIn} onPressOut={motion.onPressOut}
    >
      <Animated.View style={[styles.button, primary ? styles.primary : tone === 'quiet' ? styles.quiet : styles.secondary,
        { opacity: disabled || busy ? .55 : 1, transform: [{ scale: motion.scale }] }]}>
        {busy ? <ActivityIndicator color={labelColor} /> : icon && <Icon name={icon} color={labelColor} size={20} />}
        <Text style={[styles.buttonLabel, { color: labelColor, fontSize: 15 * scale }]}>{label}</Text>
      </Animated.View>
    </Pressable>
  );
}

export function Field({ label, scale = 1, icon, trailing, ...input }: TextInputProps & {
  label: string; scale?: number; icon?: IconName; trailing?: ReactNode;
}) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const id = useId();
  const voice = useReceptionVoice();
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<TextInput>(null);
  const keyboard = useKeyboardField();
  const disabled = input.editable === false || input.secureTextEntry === true
    || ['current-password', 'new-password', 'password'].includes(input.autoComplete ?? '') || !input.onChangeText;
  const latestTarget = useRef<VoiceField | null>(null);
  useLayoutEffect(() => {
    latestTarget.current = disabled ? null : { id, label, maxLength: input.maxLength,
      numeric: ['decimal-pad', 'numeric', 'number-pad', 'phone-pad'].includes(input.keyboardType ?? ''),
      onResult: text => input.onChangeText?.(text) };
  });
  const registerTarget = voice?.registerTarget;
  useEffect(() => {
    if (!disabled) return registerTarget?.(id, () => latestTarget.current);
  }, [disabled, id, registerTarget]);
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { fontSize: 14 * scale }]}>{label}</Text>
      <View style={styles.inputWrap}>
      <TextInput
        ref={inputRef}
        accessibilityLabel={label}
        autoCorrect={false}
        placeholderTextColor={colors.placeholder}
        selectionColor={colors.accent}
        {...input}
        onChangeText={text => { if (voice?.listening === id || voice?.preparing && voice.target?.id === id) voice.cancel(); input.onChangeText?.(text); }}
        onPressIn={event => { if (!disabled && voice?.enabled) voice.selectTarget(id); input.onPressIn?.(event); }}
        onFocus={event => {
          setFocused(true);
          keyboard?.focus(inputRef.current);
          if (!disabled && voice?.enabled) voice.selectTarget(id);
          input.onFocus?.(event);
        }}
        onBlur={event => {
          setFocused(false);
          keyboard?.blur(inputRef.current);
          input.onBlur?.(event);
        }}
        onLayout={event => { keyboard?.reveal(); input.onLayout?.(event); }}
        onContentSizeChange={event => { keyboard?.reveal(); input.onContentSizeChange?.(event); }}
        style={[styles.input, { fontSize: 16 * scale, borderColor: focused || voice?.enabled && voice.target?.id === id ? colors.accent : colors.inputBorder },
          icon && styles.inputWithIcon, !!trailing && styles.inputWithAction, input.style, input.multiline && keyboard?.inputStyle]}
      />
      {icon && <View pointerEvents="none" style={styles.inputIcon}><Icon name={icon} size={20} color={focused ? colors.accent : colors.placeholder} /></View>}
      {trailing && <View style={styles.inputAction}>{trailing}</View>}
      </View>
    </View>
  );
}

function PasswordField({ password, setPassword, scale = 1, disabled, isNew = false }: {
  password: string;
  setPassword: (value: string) => void;
  scale?: number;
  disabled?: boolean;
  isNew?: boolean;
}) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const [visible, setVisible] = useState(false);
  return (
      <Field
        label="Contraseña"
        value={password}
        onChangeText={setPassword}
        autoCapitalize="none"
        autoComplete={isNew ? 'new-password' : 'current-password'}
        secureTextEntry={!visible}
        editable={!disabled}
        maxLength={72}
        scale={scale}
        icon="lock-closed-outline"
        trailing={<Pressable accessibilityRole="button" accessibilityLabel={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          disabled={disabled} onPress={() => setVisible(current => !current)} style={styles.passwordToggle}>
          <Icon name={visible ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
        </Pressable>}
      />
  );
}

export function Notice({ message, scale = 1, tone = 'error' }: {
  message: string;
  scale?: number;
  tone?: 'error' | 'warning' | 'success';
}) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const ink = { error: colors.error, warning: colors.warning, success: colors.success }[tone];
  const fill = { error: colors.errorBackground, warning: colors.warningBackground, success: colors.successBackground }[tone];
  return (
    <View style={[styles.notice, { backgroundColor: fill }]}>
      <View style={styles.noticeIcon}><Icon name={tone === 'error' ? 'alert-circle-outline' : tone === 'success' ? 'checkmark-circle-outline' : 'information-circle-outline'} color={ink} size={21} /></View>
      <Text accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'} style={{ color: ink, fontSize: 14 * scale, fontFamily: fonts.regular, flex: 1 }}>
        {message}
      </Text>
    </View>
  );
}

export const describeError = (error: unknown, fallback: string) => error instanceof Error && error.message
  ? error.message
  : fallback;

export function LoginScreen({ onLogin, online = true, notice }: {
  onLogin: (username: string, password: string) => Promise<void>;
  online?: boolean;
  notice?: string | null;
}) {
  const styles = useReceptionStyles(baseStyles);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);

  async function submit() {
    if (submitting.current || !online) return;
    if (!username.trim() || !password) {
      setError('Escribe tu usuario y contraseña.');
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await onLogin(username.trim(), password);
      setPassword('');
    } catch (cause) {
      setError(describeError(cause, 'No se pudo iniciar sesión. Inténtalo de nuevo.'));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Page centered>
      <View style={styles.loginHero}>
        <BrandMark large />
        <Text accessibilityRole="header" style={styles.loginTitle}>Recibe y organiza{ '\n' }tu mercadería.</Text>
        <Text style={styles.loginDescription}>Ingresa con la cuenta de tu empresa.</Text>
      </View>
      <View style={styles.card}>
        <Text style={styles.loginWelcome}>Bienvenido</Text>
        <Field
          label="Usuario"
          value={username}
          onChangeText={value => { setUsername(value); setError(null); }}
          autoCapitalize="none"
          autoComplete="username"
          editable={!busy}
          maxLength={60}
          icon="person-outline"
        />
        <PasswordField password={password} setPassword={value => { setPassword(value); setError(null); }} disabled={busy} />
        {!!notice && !error && <Notice tone="warning" message={notice} />}
        {!online && <Notice tone="warning" message="Conéctate a internet para iniciar sesión." />}
        {error && <Notice message={error} />}
        <Button label={busy ? 'Iniciando sesión' : 'Iniciar sesión'} icon="arrow-forward" busy={busy} disabled={!online} onPress={() => void submit()} />
      </View>
    </Page>
  );
}

const connectionLabels: Record<SyncStatus, { label: string; description: string }> = {
  online: { label: 'Al día', description: 'Tus datos están sincronizados.' },
  offline: { label: 'Sin conexión', description: 'La app sincronizará los cambios cuando vuelva internet.' },
  syncing: { label: 'Sincronizando', description: 'Estamos actualizando tus datos.' },
  pending: { label: 'Sincronización pendiente', description: 'Puedes reintentar para actualizar tus datos.' },
};

function HomeAction({ title, description, icon, onPress, scale, primary = false, wide = false }: {
  title: string; description: string; icon: IconName; onPress(): void; scale: number; primary?: boolean; wide?: boolean;
}) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const motion = usePressMotion();
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress}
    onPressIn={motion.onPressIn} onPressOut={motion.onPressOut} style={primary || wide ? styles.homePrimaryWrap : styles.homeActionWrap}>
    <Animated.View style={[styles.homeAction, primary && styles.homeActionPrimary, wide && styles.homeActionWide, { transform: [{ scale: motion.scale }] }]}>
      <View style={[styles.homeActionIcon, primary && styles.homeActionIconPrimary]}><Icon name={icon} size={25} color={primary ? colors.onAccent : colors.accent} /></View>
      <View style={styles.homeActionText}>
        <Text style={[styles.homeActionTitle, primary && { color: colors.onAccent }, { fontSize: (primary ? 20 : 17) * scale }]}>{title}</Text>
        <Text style={[styles.homeActionDescription, primary && { color: colors.onAccent }, { fontSize: 13 * scale }]}>{description}</Text>
      </View>
      {(primary || wide) && <Icon name={primary ? 'arrow-forward' : 'chevron-forward'} color={primary ? colors.onAccent : colors.placeholder} />}
    </Animated.View>
  </Pressable>;
}

export function HomeScreen({ user, status, syncError, stats, onRefresh, onLogout, onOpenSettings, onOpenTeam, onOpenCatalog, onCreateProduct, onOpenProductionCost }: {
  user: ReceptionUser;
  status: SyncStatus;
  syncError?: string | null;
  stats?: { products: number; pendingArt: number };
  onRefresh: () => Promise<void> | void;
  onLogout: () => Promise<void> | void;
  onOpenSettings: () => void;
  onOpenTeam?: () => void;
  onOpenProductionCost?: () => void;
  onOpenCatalog: () => void;
  onCreateProduct?: () => void;
}) {
  const host = useReceptionHost();
  const { colors } = host;
  const styles = useReceptionStyles(baseStyles);
  const scale = factorFor(user.textSize);
  const canCreate = !!onCreateProduct && host.allows('writeCatalog');
  const stackedActions = scale > 1.12;
  const connection = connectionLabels[status];
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);

  async function run(action: () => Promise<void> | void, fallback: string) {
    setError(null);
    try { await action(); } catch (cause) { setError(describeError(cause, fallback)); }
  }

  return (
    <Page>
      {host.integrated ? <Title title="Recepción" scale={scale} onBack={() => { void run(onLogout, 'No se pudo volver.'); }} /> : <>
      <View style={styles.homeHeader}>
        <BrandMark />
        <IconButton icon="settings-outline" label="Abrir ajustes" onPress={onOpenSettings} />
      </View>
      <View style={styles.greeting}>
        <Text accessibilityRole="header" style={[styles.accountName, { fontSize: 25 * scale }]}>Hola, {user.name.split(' ')[0]}.</Text>
        <Text style={[styles.description, { fontSize: 14 * scale }]}>{host.businessName || user.businessName}</Text>
        <View style={styles.roleBadge}><Icon name={user.role === 'admin' ? 'shield-checkmark-outline' : 'color-palette-outline'} size={14} />
          <Text style={[styles.roleText, { fontSize: 12 * scale }]}>{host.integrated && user.role !== 'admin' && !host.allows('markArt') ? 'Consulta' : roleNames[user.role]}</Text>
        </View>
      </View>
      <ReadAloudButton text={`Recepción. Hola, ${user.name}. ${canCreate ? 'Registra un producto, consulta el catálogo o abre Ajustes.' : host.allows('markArt') ? 'Consulta los productos y prepara el material de diseño.' : 'Consulta las fichas de los productos de tu empresa.'}`} scale={scale} />
      </>}
      {canCreate && onCreateProduct && <HomeAction title="Registrar producto" description="Escanea una ficha o escribe los datos" icon="add" primary scale={scale} onPress={onCreateProduct} />}
      {!canCreate && <HomeAction title="Productos" description={stats ? `${stats.pendingArt} con arte pendiente` : 'Consulta los productos del equipo'}
        icon="cube-outline" scale={scale} onPress={onOpenCatalog} primary />}
      <View style={styles.homeGrid}>
        {user.role === 'admin' && host.allows('viewCosts') && onOpenProductionCost && <HomeAction title="Costos de producción" description="Materiales, mano de obra y gastos" icon="calculator-outline" scale={scale} onPress={onOpenProductionCost} wide />}
        {canCreate && <HomeAction title="Productos" description={stats ? `${stats.products} registrados` : 'Consulta tus productos'}
          icon="cube-outline" scale={scale} onPress={onOpenCatalog} wide={stackedActions} />}
        {!host.integrated && <HomeAction title="Ajustes" description="Ajusta el texto y la voz" icon="options-outline" scale={scale} onPress={onOpenSettings} wide={stackedActions} />}
      </View>
      {(!host.integrated || status !== 'online' || !!syncError || !!error) && <View style={styles.card}>
        <View style={styles.connection} accessibilityLiveRegion="polite">
          <View style={[styles.syncIcon, { backgroundColor: status === 'online' ? colors.successBackground : colors.tint }]}>
            {status === 'syncing' ? <ActivityIndicator color={colors.accent} /> : <Icon name={status === 'online' ? 'cloud-done-outline' : status === 'offline' ? 'cloud-offline-outline' : 'cloud-upload-outline'}
              color={status === 'online' ? colors.success : colors.accent} />}
          </View>
          <View style={styles.syncText}>
            <Text style={[styles.headingSmall, { fontSize: 15 * scale }]}>{connection.label}</Text>
            <Text style={[styles.description, { fontSize: 12 * scale }]}>{connection.description}</Text>
          </View>
          <IconButton icon="refresh-outline" label={status === 'pending' ? 'Reintentar sincronización' : 'Actualizar datos'}
            disabled={status === 'offline' || status === 'syncing' || closing}
            onPress={() => void run(onRefresh, 'No se pudo actualizar. Inténtalo de nuevo.')} />
        </View>
      </View>}
      {!!(error || syncError) && <Notice message={error || syncError || ''} scale={scale} />}
      {host.integrated ? <Pressable accessibilityRole="button" accessibilityLabel="Preferencias de Recepción" onPress={onOpenSettings}
        style={styles.modulePreferences}><Icon name="options-outline" size={18} /><Text style={[styles.description, { fontSize: 12 * scale }]}>Texto y voz</Text></Pressable> : <View style={styles.actions}>
        {user.role === 'admin' && host.allows('manageAccess') && onOpenTeam && <Button label="Usuarios de la empresa" icon="people-outline" onPress={host.onOpenSettings ?? onOpenTeam} scale={scale} tone="secondary" />}
        <Button label={host.integrated ? closing ? 'Volviendo a Lumis' : 'Volver a Lumis' : closing ? 'Cerrando sesión' : 'Cerrar sesión'} icon={host.integrated ? 'arrow-back' : 'log-out-outline'} busy={closing} scale={scale} tone="quiet" onPress={() => {
          setClosing(true);
          void run(onLogout, host.integrated ? 'No se pudo volver a Lumis.' : 'No se pudo cerrar sesión.').finally(() => setClosing(false));
        }} />
      </View>}
    </Page>
  );
}

export function SettingsScreen({ user, onChangeTextSize, onBack }: {
  user: ReceptionUser;
  onChangeTextSize: (value: TextSize) => Promise<void> | void;
  onBack?: () => void;
}) {
  const host = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const scale = factorFor(user.textSize);
  const [error, setError] = useState<string | null>(null);

  async function changeTextSize(value: TextSize) {
    setError(null);
    try {
      await onChangeTextSize(value);
    } catch (cause) {
      setError(describeError(cause, 'No se pudo guardar el tamaño del texto.'));
    }
  }

  return (
    <Page>
      <Title title={host.integrated ? 'Preferencias de Recepción' : 'Ajustes'} scale={scale} onBack={onBack} />
      <View style={styles.card}>
        <View style={styles.connection}><View style={styles.syncIcon}><Icon name="text-outline" /></View>
          <View style={styles.syncText}><Text accessibilityRole="header" style={[styles.headingSmall, { fontSize: 18 * scale }]}>Tamaño del texto</Text>
            <Text style={[styles.description, { fontSize: 13 * scale }]}>Elige el tamaño que te resulte cómodo.</Text>
          </View>
        </View>
        <View accessibilityRole="radiogroup" style={styles.options}>
          {sizes.map(({ label, value }) => (
            <RadioButton
              key={value}
              label={label}
              checked={user.textSize === value}
              onPress={() => void changeTextSize(value)}
              scale={scale}
            />
          ))}
        </View>
        {error && <Notice message={error} scale={scale} />}
      </View>
      <VoiceSettings scale={scale} />
    </Page>
  );
}

function RadioButton({ label, checked, onPress, scale, disabled }: {
  label: string;
  checked: boolean;
  onPress: () => void;
  scale: number;
  disabled?: boolean;
}) {
  const styles = useReceptionStyles(baseStyles);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.option, checked && styles.optionChecked]}
    >
      <View style={[styles.radio, checked && styles.radioChecked]}>{checked && <View style={styles.radioPoint} />}</View>
      <Text style={[styles.optionText, { fontSize: 16 * scale }]}>{label}</Text>
    </Pressable>
  );
}

export function TeamScreen({ user, users, status, loading = false, error, onRefresh, onCreateUser, onBack }: {
  user: ReceptionUser;
  users: ReceptionUser[];
  status: SyncStatus;
  loading?: boolean;
  error?: string | null;
  onRefresh: () => Promise<void> | void;
  onCreateUser: (input: CreateReceptionUser) => Promise<void>;
  onBack?: () => void;
}) {
  const styles = useReceptionStyles(baseStyles);
  const scale = factorFor(user.textSize);
  const online = status !== 'offline';
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  async function refresh() {
    setRefreshError(null);
    try { await onRefresh(); }
    catch (cause) { setRefreshError(describeError(cause, 'No se pudo actualizar el equipo.')); }
  }

  if (user.role !== 'admin') return null;

  if (creating) {
    return <NewAccountForm key="create" scale={scale} online={online} onBack={() => setCreating(false)} onCreate={async input => {
      await onCreateUser(input);
      setNotice(`${input.name} ya puede iniciar sesión.`);
      setCreating(false);
    }} />;
  }

  return (
    <Page key="team">
      <Title title="Usuarios de la empresa" scale={scale} onBack={onBack} />
      {!online && <Notice tone="warning" message="Conéctate a internet para crear cuentas." scale={scale} />}
      {notice && <Notice tone="success" message={notice} scale={scale} />}
      {!!(refreshError || error) && <Notice message={refreshError || error || ''} scale={scale} />}
      <Button label="Crear usuario" icon="person-add-outline" scale={scale} disabled={!online} onPress={() => { setNotice(null); setCreating(true); }} />
      <View style={styles.card}>
        {users.map(member => (
          <View key={member.id} style={styles.member}>
            <View style={styles.memberIcon}><Icon name={member.role === 'admin' ? 'shield-checkmark-outline' : 'color-palette-outline'} /></View>
            <View style={styles.syncText}>
              <Text style={[styles.headingSmall, { fontSize: 16 * scale }]}>{member.name}</Text>
              <Text style={[styles.description, { fontSize: 13 * scale }]}>{roleNames[member.role]} · @{member.username}</Text>
            </View>
          </View>
        ))}
        {!users.length && <Text style={[styles.description, { fontSize: 16 * scale }]}>
          {loading ? 'Cargando usuarios…' : online ? 'La lista de usuarios no está disponible.' : 'No hay una lista guardada en este dispositivo.'}
        </Text>}
        <Button
          label={loading ? 'Actualizando' : 'Actualizar lista'}
          busy={loading}
          disabled={!online}
          tone="secondary"
          scale={scale}
          onPress={() => void refresh()}
        />
      </View>
    </Page>
  );
}

function NewAccountForm({ onBack, scale, online, onCreate }: {
  onBack: () => void;
  scale: number;
  online: boolean;
  onCreate: (input: CreateReceptionUser) => Promise<void>;
}) {
  const styles = useReceptionStyles(baseStyles);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<CreateReceptionUser['role']>('designer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitting = useRef(false);

  async function submit() {
    if (submitting.current || !online) return;
    if (name.trim().length < 2) return setError('Escribe un nombre de al menos dos caracteres.');
    if (!/^[a-zA-Z0-9._-]{3,60}$/.test(username.trim())) {
      return setError('El usuario debe tener entre 3 y 60 caracteres y puede incluir letras, números, puntos y guiones.');
    }
    if (password.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.');
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      await onCreate({ name: name.trim(), username: username.trim(), password, role });
    } catch (cause) {
      setError(describeError(cause, 'No se pudo crear el usuario. Inténtalo de nuevo.'));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <Page>
      <Title title="Crear usuario" onBack={busy ? undefined : onBack} scale={scale} />
      <View style={styles.card}>
        <Field label="Nombre" value={name} onChangeText={setName} autoCapitalize="words" maxLength={120} editable={!busy} scale={scale} />
        <Field label="Usuario" value={username} onChangeText={setUsername} autoCapitalize="none" maxLength={60} editable={!busy} scale={scale} />
        <PasswordField password={password} setPassword={setPassword} disabled={busy} isNew scale={scale} />
        <Text style={[styles.fieldLabel, { fontSize: 16 * scale }]}>Rol</Text>
        <View accessibilityRole="radiogroup" style={styles.options}>
          <RadioButton label="Diseñador" checked={role === 'designer'} onPress={() => setRole('designer')} disabled={busy} scale={scale} />
          <RadioButton label="Administrador" checked={role === 'admin'} onPress={() => setRole('admin')} disabled={busy} scale={scale} />
        </View>
        {!online && <Notice tone="warning" message="Conéctate a internet para crear la cuenta." scale={scale} />}
        {error && <Notice message={error} scale={scale} />}
        <Button label={busy ? 'Creando usuario' : 'Crear usuario'} busy={busy} disabled={!online} scale={scale} onPress={() => void submit()} />
      </View>
    </Page>
  );
}

const baseStyles = StyleSheet.create({
  modulePreferences: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, paddingHorizontal: 20, paddingVertical: 16 },
  centered: { justifyContent: 'center' },
  content: { alignSelf: 'center', width: '100%', maxWidth: layout.contentWidth, gap: 20 },
  heading: { gap: 9, marginBottom: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  title: { color: colors.text, fontFamily: fonts.bold, flex: 1 },
  centerTitle: { textAlign: 'center' },
  headerSpacer: { width: 44 },
  description: { color: colors.muted, fontFamily: fonts.regular },
  headingSmall: { color: colors.text, fontFamily: fonts.semibold },
  loginHero: { alignItems: 'center', gap: 18, paddingTop: 28, paddingBottom: 6 },
  loginTitle: { color: colors.text, fontSize: 27, lineHeight: 38, fontFamily: fonts.bold, textAlign: 'center', marginTop: 4 },
  loginDescription: { color: colors.muted, fontSize: 14, fontFamily: fonts.regular, textAlign: 'center' },
  loginWelcome: { fontFamily: fonts.semibold, fontSize: 22, color: colors.text, marginBottom: 4 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: shape.card, padding: 20, gap: 18 },
  homeHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, marginBottom: 6 },
  greeting: { gap: 6 },
  accountName: { color: colors.text, fontFamily: fonts.bold },
  roleBadge: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4, paddingVertical: 4, paddingHorizontal: 9, borderRadius: 8, backgroundColor: colors.tint },
  roleText: { fontFamily: fonts.medium, color: colors.accent },
  homeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  homeActionWrap: { flexGrow: 1, flexBasis: 145 },
  homePrimaryWrap: { width: '100%' },
  homeAction: { flex: 1, padding: 19, gap: 14, borderRadius: shape.card, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  homeActionPrimary: { flexDirection: 'row', alignItems: 'center', paddingVertical: 23, backgroundColor: colors.accent, borderColor: colors.accent },
  homeActionWide: { flexDirection: 'row', alignItems: 'center' },
  homeActionIcon: { width: 46, height: 46, borderRadius: 15, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' },
  homeActionIconPrimary: { backgroundColor: '#ffffff22' },
  homeActionText: { flex: 1, gap: 6 },
  homeActionTitle: { color: colors.text, fontFamily: fonts.semibold },
  homeActionDescription: { color: colors.muted, fontFamily: fonts.regular },
  onPrimary: { color: colors.surface },
  actions: { gap: 12 },
  button: { minHeight: 54, paddingHorizontal: 18, paddingVertical: 14, borderRadius: shape.button, borderWidth: 1, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  secondary: { backgroundColor: colors.surface, borderColor: '#d9d3ff' },
  quiet: { backgroundColor: 'transparent', borderColor: 'transparent' },
  buttonLabel: { flexShrink: 1, textAlign: 'center', fontFamily: fonts.semibold },
  field: { gap: 7 },
  fieldLabel: { color: colors.muted, fontFamily: fonts.medium },
  inputWrap: { position: 'relative' },
  input: { minHeight: 56, paddingHorizontal: 15, paddingVertical: 13, fontFamily: fonts.regular, backgroundColor: colors.input, color: colors.text, borderRadius: shape.input, borderWidth: 1, borderColor: colors.inputBorder },
  inputWithIcon: { paddingLeft: 46 },
  inputWithAction: { paddingRight: 54 },
  inputIcon: { position: 'absolute', left: 16, top: 0, bottom: 0, justifyContent: 'center' },
  inputAction: { position: 'absolute', right: 4, top: 0, bottom: 0, justifyContent: 'center' },
  passwordToggle: { width: 44, minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  textButton: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  textLink: { color: colors.accent, fontFamily: fonts.semibold },
  notice: { padding: 14, borderRadius: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeIcon: { paddingTop: 1 },
  connection: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.warning },
  dotGreen: { backgroundColor: colors.success },
  dotAccent: { backgroundColor: colors.accent },
  syncIcon: { height: 42, width: 42, borderRadius: 14, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.tint },
  syncText: { flex: 1, gap: 4, minWidth: 0 },
  options: { gap: 8 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 52, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 13 },
  optionChecked: { backgroundColor: colors.tint, borderColor: colors.accent },
  optionText: { color: colors.text, flexShrink: 1, fontFamily: fonts.medium },
  radio: { justifyContent: 'center', alignItems: 'center', width: 21, height: 21, borderRadius: 11, borderColor: colors.muted, borderWidth: 1.5 },
  radioChecked: { borderColor: colors.accent },
  radioPoint: { width: 11, height: 11, borderRadius: 6, backgroundColor: colors.accent },
  member: { paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: colors.border, gap: 12, flexDirection: 'row', alignItems: 'center' },
  memberIcon: { height: 44, width: 44, borderRadius: 15, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' },
});
