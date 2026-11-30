// Theme exports
export { darkTheme, lightTheme, normalTheme } from './styles/theme';
export type { Theme, ThemeMode } from './styles/theme';
export { THEME_STORAGE_KEY, ThemeProvider, useTheme } from './styles/ThemeProvider';
export { darkThemeClass, lightThemeClass, normalThemeClass, vars } from './styles/theme.css';
export { breakpoints, media } from './styles/breakpoints';
export type { BreakpointName } from './styles/breakpoints';

// Hooks
export { useConfirm } from './hooks/useConfirm';
export type { ConfirmOptions, UseConfirmReturn } from './hooks/useConfirm';
export { useToast } from './hooks/useToast';
export { getScrollBehavior } from './hooks/scrollBehavior';
export type { ToastMessage, UseToastReturn } from './hooks/useToast';
export { useDebouncedValue } from './hooks/useDebouncedValue';
export { useFilterParamSetter } from './hooks/useFilterParamSetter';
export type { FilterParamSetterOptions } from './hooks/useFilterParamSetter';

// Foundation Components
export { Logo } from './components/ui/Logo';
export type { LogoProps } from './components/ui/Logo';
export { Avatar } from './components/ui/Avatar';
export { Badge } from './components/ui/Badge';
export { StatusBadge } from './components/ui/StatusBadge';
export type { StatusBadgeProps } from './components/ui/StatusBadge';
export { Tabs } from './components/ui/Tabs';
export type { TabItem, TabsProps } from './components/ui/Tabs';
export { MatchReasonChips } from './components/ui/MatchReasonChips';
export type {
  MatchReasonChip,
  MatchReasonChipKind,
  MatchReasonChipsProps,
} from './components/ui/MatchReasonChips';
export { Button } from './components/ui/Button';
export { DropdownButton } from './components/ui/DropdownButton/DropdownButton';
export type { DropdownButtonProps } from './components/ui/DropdownButton/DropdownButton';
export { DropdownMenu } from './components/ui/DropdownMenu';
export type { DropdownMenuItem, DropdownMenuProps } from './components/ui/DropdownMenu';
export { Tooltip } from './components/ui/Tooltip/Tooltip';
export type { TooltipProps } from './components/ui/Tooltip/Tooltip';
export { default as DateTime } from './components/ui/DateTime/DateTime';
export { Heading } from './components/ui/Heading';
export { DotSpinner, Spinner } from './components/ui/Spinner';
export { Skeleton, SkeletonCard, SkeletonTableRow, SkeletonText } from './components/ui/Skeleton';
export { Text } from './components/ui/Text';

// Layout Components
export { Container } from './components/layout/Container';
export { Stack } from './components/layout/Stack';
export { PageHeader } from './components/ui/PageHeader';
export type { PageHeaderProps } from './components/ui/PageHeader';
export { SplitPaneDetail } from './components/layout/SplitPaneDetail';
export type {
  SplitPaneDetailProps,
  SplitPaneListItemRenderContext,
} from './components/layout/SplitPaneDetail';
export { Card, CardContent, CardFooter, CardHeader } from './components/ui/Card';

// Data Components
export { EntityInspector } from './components/data/EntityInspector';
export type { EntityInspectorProps, EntityInspectorTab } from './components/data/EntityInspector';
export { QueryBoundary } from './components/data/QueryBoundary';
export type { QueryBoundaryProps } from './components/data/QueryBoundary';
export { SearchToolbar } from './components/data/SearchToolbar';
export type {
  SearchToolbarProps,
  SearchToolbarActiveFilter,
  FilterConfig,
} from './components/data/SearchToolbar';

// Form Components
export { CheckboxInput } from './components/form/CheckboxInput';
export { SelectInput } from './components/form/SelectInput/';
export type { SelectOption } from './components/form/SelectInput/';
export { TextArea } from './components/form/TextArea';
// `TextInput` is deprecated — prefer `Input`. Still exported for existing
// consumers; do not add new call sites.
export { TextInput } from './components/form/TextInput';
export { Input } from './components/ui/Input';
export { FormField, FormRow, FormSection } from './components/form/FormField';
export type {
  FormFieldProps,
  FormRowColumns,
  FormRowProps,
  FormSectionProps,
} from './components/form/FormField';
export { DateRangePicker, createDefaultDateRangePresets } from './components/form/DateRangePicker';
export type {
  DateRangePickerProps,
  DateRangeValue,
  DateRangePreset,
} from './components/form/DateRangePicker';

// Feedback Components
export { Alert } from './components/ui/Alert';
export { Modal } from './components/ui/Modal';
export { ConfirmDialog } from './components/ui/ConfirmDialog';

// Navigation Components
export { Breadcrumbs } from './components/navigation/Breadcrumbs';
export { Footer, SourceCodeLink, SOURCE_CODE_URL } from './components/navigation/Footer';
export { Header } from './components/navigation/Header';
export { Navbar } from './components/navigation/Navbar';
export { NavSidebar } from './components/navigation/NavSidebar';
export {
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_EXPANDED_WIDTH,
  SIDEBAR_MOBILE_MAX_WIDTH,
} from './components/navigation/NavSidebar';
export type {
  NavSidebarProps,
  NavSidebarGroup,
  NavSidebarItem,
} from './components/navigation/NavSidebar';

// Form components
export * from './components/form/FileUpload';

// UI components
export * from './components/ui/EmptyState';
export { ErrorBoundary } from './components/ui/ErrorBoundary';
export type { ErrorBoundaryProps } from './components/ui/ErrorBoundary';
export { NotFoundPage } from './components/ui/NotFoundPage';
export type { NotFoundPageProps, NotFoundSuggestion } from './components/ui/NotFoundPage';
export { ErrorState } from './components/ui/ErrorState';
export type { ErrorStateProps, ErrorStateSize } from './components/ui/ErrorState';
export * from './components/ui/Stepper';
export { Toast, ToastContainer } from './components/ui/Toast';
export type { ToastContainerProps, ToastPosition, ToastProps } from './components/ui/Toast';

// ADS-125: app-wide toast notifications (in-house; styled by a static CSS file so it meets the CSP)
export { Toaster, toast } from './components/ui/Toaster';
export type {
  ToastAction,
  ToasterPosition,
  ToasterProps,
  ToastOptions,
  ToastType,
} from './components/ui/Toaster';

// Types
export type {
  AlertProps,
  AlertVariant,
  BreadcrumbItem,
  BreadcrumbsProps,
  ButtonProps,
  ButtonSize,
  ButtonVariant,
  CheckboxInputProps,
  ContainerProps,
  InputProps,
  ModalProps,
  ModalSize,
  NavbarProps,
  SelectInputProps,
  StackProps,
  TextAreaProps,
  TextInputProps,
} from './types';

export type { ConfirmDialogProps } from './components/ui/ConfirmDialog';

// Component Types
export type { FooterProps, SourceCodeLinkProps } from './components/navigation/Footer';
export type { HeaderProps } from './components/navigation/Header';

// Analytics chart primitives + report builder (ADS-105)
export { ChartFrame } from './components/charts/ChartFrame';
export type { ChartFrameProps } from './components/charts/ChartFrame';
export { LineChart } from './components/charts/LineChart';
export type { LineChartProps } from './components/charts/LineChart';
export { BarChart } from './components/charts/BarChart';
export type { BarChartProps } from './components/charts/BarChart';
export { PieChart } from './components/charts/PieChart';
export type { PieChartProps } from './components/charts/PieChart';
export { AreaChart } from './components/charts/AreaChart';
export type { AreaChartProps } from './components/charts/AreaChart';
export { MetricCard } from './components/charts/MetricCard';
export type { MetricCardProps, MetricCardFormat } from './components/charts/MetricCard';
export { DataTable } from './components/charts/DataTable';
export type {
  DataTableProps,
  DataTableColumn,
  DataTableRowVariant,
  SortDirection,
} from './components/charts/DataTable';
export { PALETTE as ChartPalette } from './components/charts/types';
export type { ChartSeries, ChartDatum } from './components/charts/types';

export { ReportRenderer } from './components/reports/ReportRenderer';
export type {
  ReportRendererProps,
  ReportRendererWidget,
} from './components/reports/ReportRenderer';
export { ReportBuilder } from './components/reports/ReportBuilder';
export type { ReportBuilderProps, ReportBuilderConfig } from './components/reports/ReportBuilder';
export { FilterPanel } from './components/reports/FilterPanel';
export type { FilterPanelProps, FilterPanelValue } from './components/reports/FilterPanel';
export {
  WidgetPicker,
  DEFAULT_PRESETS as DEFAULT_WIDGET_PRESETS,
} from './components/reports/WidgetPicker';
export type { WidgetPickerProps, WidgetPreset } from './components/reports/WidgetPicker';
export { DrillDownModal } from './components/reports/DrillDownModal';
export type { DrillDownModalProps } from './components/reports/DrillDownModal';

// ADS-14: Shared image components
export { ProgressiveImage } from './components/ui/ProgressiveImage';
export type { ProgressiveImageProps } from './components/ui/ProgressiveImage';
export { PetImage } from './components/ui/PetImage';
export type { PetImageProps } from './components/ui/PetImage';

// PWA install prompt
export { InstallPwaBanner } from './components/ui/InstallPwaBanner';
export type { InstallPwaBannerProps } from './components/ui/InstallPwaBanner';

// Dismissible sanction banner (ADS C4-5)
export { SanctionBanner } from './components/ui/SanctionBanner';
export type { ActiveSanction, SanctionBannerProps } from './components/ui/SanctionBanner';

// A11y primitives
export { SkipLink } from './components/ui/SkipLink';
export type { SkipLinkProps } from './components/ui/SkipLink';
