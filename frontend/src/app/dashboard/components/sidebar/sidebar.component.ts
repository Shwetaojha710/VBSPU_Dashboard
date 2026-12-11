import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { NavItem } from '../../dashboard.models';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-sidebar',
  imports: [IconComponent, RouterLink, RouterLinkActive],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.is-collapsed]': 'collapsed()' }
})
export class SidebarComponent {
  private readonly router = inject(Router);

  readonly items = input.required<NavItem[]>();
  readonly collapsed = input(false);
  readonly collapseToggle = output<void>();

  protected readonly filterQuery = signal('');
  protected readonly expanded = signal<Set<string>>(new Set());

  private readonly currentPath = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map(() => this.routePath()),
      startWith(this.routePath())
    ),
    { initialValue: this.routePath() }
  );

  protected readonly visibleItems = computed(() => {
    const q = this.collapsed() ? '' : this.filterQuery().trim().toLowerCase();
    const list = this.items();
    if (!q) return list;
    return list
      .map((item) => filterNavItem(item, q))
      .filter((item): item is NavItem => item != null);
  });

  constructor() {
    // Keep the group open when a child route is active (or when filtering).
    effect(() => {
      const path = this.currentPath();
      const q = this.filterQuery().trim();
      const current = untracked(() => this.expanded());
      const next = new Set(current);
      let changed = false;
      for (const item of this.items()) {
        if (!item.children?.length) continue;
        if ((q || childContainsPath(item, path)) && !next.has(item.path)) {
          next.add(item.path);
          changed = true;
        }
      }
      if (changed) this.expanded.set(next);
    });
  }

  protected isExpanded(item: NavItem): boolean {
    if (this.filterQuery().trim()) return Boolean(item.children?.length);
    return this.expanded().has(item.path);
  }

  protected toggleGroup(item: NavItem, event: Event): void {
    if (!item.children?.length) return;
    event.preventDefault();
    event.stopPropagation();
    const next = new Set(this.expanded());
    if (next.has(item.path)) next.delete(item.path);
    else next.add(item.path);
    this.expanded.set(next);
  }

  protected onFilterInput(value: string): void {
    this.filterQuery.set(value);
  }

  protected clearFilter(): void {
    this.filterQuery.set('');
  }

  protected isGroupActive(item: NavItem): boolean {
    return childContainsPath(item, this.currentPath());
  }

  private routePath(): string {
    const url = this.router.url.split('?')[0].replace(/^\//, '');
    return url.split('/')[0] ?? '';
  }
}

function childContainsPath(item: NavItem, path: string): boolean {
  if (!item.children?.length) return false;
  return item.children.some((c) => c.path === path || childContainsPath(c, path));
}

function filterNavItem(item: NavItem, q: string): NavItem | null {
  const selfMatch = item.label.toLowerCase().includes(q) || item.path.toLowerCase().includes(q);
  const children = (item.children || [])
    .map((c) => filterNavItem(c, q))
    .filter((c): c is NavItem => c != null);
  if (selfMatch) return { ...item, children: item.children };
  if (children.length) return { ...item, children, hasChildren: true };
  return null;
}
