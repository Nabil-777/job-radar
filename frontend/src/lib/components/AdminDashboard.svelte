<script lang="ts">
	import { onMount } from 'svelte';
	import {
		fetchAdminOverview,
		fetchAdminUsers,
		updateAdminUserRole,
		revokeAdminUserSessions,
		deleteAdminUser,
		type AdminOverview,
		type AdminUserItem
	} from '#lib/api.js';
	import { toast } from 'svelte-sonner';
	import {
		ShieldCheck,
		Users,
		Key,
		Activity,
		Database,
		RefreshCw,
		Search,
		UserCheck,
		UserMinus,
		LogOut,
		Trash2,
		Lock,
		CheckCircle2,
		FileText
	} from 'lucide-svelte';

	let overview = $state<AdminOverview | null>(null);
	let users = $state<AdminUserItem[]>([]);
	let isLoading = $state<boolean>(true);
	let searchQuery = $state<string>('');
	let roleFilter = $state<string>('all');
	let busyUserId = $state<string>('');

	async function loadAdminData() {
		isLoading = true;
		try {
			const [ov, usr] = await Promise.all([
				fetchAdminOverview(),
				fetchAdminUsers({ q: searchQuery, role: roleFilter })
			]);
			overview = ov;
			users = usr.users || [];
		} catch (err: any) {
			toast.error(err.message || 'Failed to load Admin Dashboard');
		} finally {
			isLoading = false;
		}
	}

	async function refreshUsersOnly() {
		try {
			const usr = await fetchAdminUsers({ q: searchQuery, role: roleFilter });
			users = usr.users || [];
		} catch (err: any) {
			toast.error(err.message || 'Failed to filter users');
		}
	}

	async function handleToggleRole(u: AdminUserItem) {
		const nextRole = u.role === 'admin' ? 'user' : 'admin';
		busyUserId = u.id;
		try {
			const res = await updateAdminUserRole(u.id, nextRole);
			toast.success(res.message);
			await loadAdminData();
		} catch (err: any) {
			toast.error(err.message || 'Failed to update role');
		} finally {
			busyUserId = '';
		}
	}

	async function handleRevokeSessions(u: AdminUserItem) {
		busyUserId = u.id;
		try {
			const res = await revokeAdminUserSessions(u.id);
			toast.success(res.message);
			await loadAdminData();
		} catch (err: any) {
			toast.error(err.message || 'Failed to revoke sessions');
		} finally {
			busyUserId = '';
		}
	}

	let pendingDeleteUserId = $state('');

	async function handleDeleteUser(u: AdminUserItem) {
		if (pendingDeleteUserId !== u.id) {
			pendingDeleteUserId = u.id;
			toast.warning(`Click delete again to permanently remove ${u.email}`);
			setTimeout(() => {
				if (pendingDeleteUserId === u.id) pendingDeleteUserId = '';
			}, 5000);
			return;
		}
		pendingDeleteUserId = '';
		busyUserId = u.id;
		try {
			const res = await deleteAdminUser(u.id);
			toast.success(res.message);
			await loadAdminData();
		} catch (err: any) {
			toast.error(err.message || 'Failed to delete user');
		} finally {
			busyUserId = '';
		}
	}

	function formatDate(iso: string): string {
		try {
			return new Date(iso).toLocaleDateString(undefined, {
				year: 'numeric',
				month: 'short',
				day: 'numeric'
			});
		} catch {
			return iso;
		}
	}

	function formatUptime(sec: number): string {
		const hrs = Math.floor(sec / 3600);
		const mins = Math.floor((sec % 3600) / 60);
		return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m ${sec % 60}s`;
	}

	onMount(() => {
		loadAdminData();
	});
</script>

<div class="space-y-5">
	<!-- Top Banner -->
	<div class="rounded-[10px] border border-amber-500/25 bg-gradient-to-r from-amber-500/10 via-surface-1 to-surface-1 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
		<div class="space-y-1">
			<div class="inline-flex items-center gap-2">
				<ShieldCheck class="h-5 w-5 text-amber-400" />
				<h2 class="text-base font-semibold text-text-1">Admin Command Center</h2>
				<span class="rounded bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-mono text-amber-300 uppercase">
					Owner RBAC
				</span>
			</div>
			<p class="text-xs text-text-2">
				Server API keys are locked to Admin accounts only. Every newly registered user receives standard <code class="font-mono text-text-1">user</code> access and must supply their own BYOK API keys.
			</p>
		</div>

		<button
			type="button"
			onclick={loadAdminData}
			disabled={isLoading}
			class="h-8 px-3 rounded-[6px] border border-border bg-surface-2 hover:bg-surface-3 text-text-1 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 disabled:opacity-50"
		>
			<RefreshCw class={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
			<span>Refresh</span>
		</button>
	</div>

	<!-- KPI Cards -->
	{#if overview}
		<div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
			<div class="rounded-[8px] border border-border bg-surface-1 p-4 space-y-1">
				<div class="flex items-center justify-between text-[11px] font-mono text-text-3 uppercase">
					<span>Registered Users</span>
					<Users class="h-3.5 w-3.5 text-brand-400" />
				</div>
				<div class="text-2xl font-bold font-mono text-text-1 num">{overview.stats.totalUsers}</div>
				<div class="text-[11px] text-text-3 font-mono">
					{overview.stats.adminCount} admin · {overview.stats.regularUsersCount} standard
				</div>
			</div>

			<div class="rounded-[8px] border border-border bg-surface-1 p-4 space-y-1">
				<div class="flex items-center justify-between text-[11px] font-mono text-text-3 uppercase">
					<span>BYOK Key Vault</span>
					<Key class="h-3.5 w-3.5 text-amber-400" />
				</div>
				<div class="text-2xl font-bold font-mono text-text-1 num">{overview.stats.byokUsersCount}</div>
				<div class="text-[11px] text-emerald-400 font-mono truncate">
					Server: {overview.serverAi.providers.length ? overview.serverAi.providers.join(', ') : 'none'}
				</div>
			</div>

			<div class="rounded-[8px] border border-border bg-surface-1 p-4 space-y-1">
				<div class="flex items-center justify-between text-[11px] font-mono text-text-3 uppercase">
					<span>Tracked Apps</span>
					<Database class="h-3.5 w-3.5 text-emerald-400" />
				</div>
				<div class="text-2xl font-bold font-mono text-text-1 num">{overview.stats.totalApplications}</div>
				<div class="text-[11px] text-text-3 font-mono">
					{overview.stats.appliedCount} applied · {overview.stats.savedCount} saved
				</div>
			</div>

			<div class="rounded-[8px] border border-border bg-surface-1 p-4 space-y-1">
				<div class="flex items-center justify-between text-[11px] font-mono text-text-3 uppercase">
					<span>Sessions & Jobs</span>
					<Activity class="h-3.5 w-3.5 text-teal-400" />
				</div>
				<div class="text-2xl font-bold font-mono text-text-1 num">{overview.stats.activeSessions}</div>
				<div class="text-[11px] text-text-3 font-mono">
					{overview.stats.totalJobs} jobs · up {formatUptime(overview.uptimeSeconds)}
				</div>
			</div>
		</div>
	{/if}

	<!-- Server Key Isolation Proof Card -->
	<div class="rounded-[8px] border border-emerald-500/25 bg-emerald-500/5 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
		<div class="flex items-center gap-2 text-emerald-300">
			<Lock class="h-3.5 w-3.5 shrink-0" />
			<span class="font-medium">API Key Isolation Active:</span>
			<span class="text-text-2">Non-admin requests run inside isolated AsyncLocalStorage contexts and cannot read <code class="font-mono text-text-1">.env</code> AI keys.</span>
		</div>
		<span class="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-mono text-emerald-300">
			AES-256-GCM BYOK
		</span>
	</div>

	<!-- User Management Table -->
	<div class="rounded-[10px] border border-border bg-surface-1 overflow-hidden">
		<div class="p-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
			<div>
				<h3 class="text-sm font-semibold text-text-1">Users & Access Control</h3>
				<p class="text-[11px] text-text-3">Manage user roles, active sessions, and inspect BYOK key status ({users.length} shown)</p>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				<div class="relative">
					<Search class="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-text-3" />
					<input
						type="text"
						bind:value={searchQuery}
						oninput={refreshUsersOnly}
						placeholder="Search email or name..."
						class="h-8 w-52 rounded-[6px] border border-border bg-surface-2 pl-8 pr-2.5 text-xs text-text-1 focus:border-brand-500 focus:outline-none"
					/>
				</div>

				<div class="inline-flex rounded-[6px] border border-border bg-surface-2 p-0.5 text-[11px]">
					{#each [
						{ id: 'all', label: 'All' },
						{ id: 'admin', label: 'Admins' },
						{ id: 'user', label: 'Users' },
						{ id: 'byok', label: 'BYOK' }
					] as f}
						<button
							type="button"
							onclick={() => { roleFilter = f.id; refreshUsersOnly(); }}
							class={`px-2 py-1 rounded-[4px] font-medium cursor-pointer transition-colors ${
								roleFilter === f.id ? 'bg-surface-1 text-text-1 shadow-sm' : 'text-text-3 hover:text-text-1'
							}`}
						>
							{f.label}
						</button>
					{/each}
				</div>
			</div>
		</div>

		<div class="overflow-x-auto">
			<table class="w-full text-left border-collapse text-xs">
				<thead>
					<tr class="border-b border-border bg-surface-2/40 text-[10.5px] font-mono uppercase text-text-3">
						<th class="py-2.5 px-4">User</th>
						<th class="py-2.5 px-3">Role</th>
						<th class="py-2.5 px-3">API Key Mode</th>
						<th class="py-2.5 px-3">Tracker / CV</th>
						<th class="py-2.5 px-3">Sessions</th>
						<th class="py-2.5 px-3">Joined</th>
						<th class="py-2.5 px-4 text-right">Actions</th>
					</tr>
				</thead>
				<tbody class="divide-y divide-border/60">
					{#if isLoading && users.length === 0}
						<tr>
							<td colspan="7" class="py-8 text-center text-text-3 font-mono">Loading users...</td>
						</tr>
					{:else if users.length === 0}
						<tr>
							<td colspan="7" class="py-8 text-center text-text-3 font-mono">No matching users found.</td>
						</tr>
					{:else}
						{#each users as u (u.id)}
							<tr class="hover:bg-surface-2/30 transition-colors">
								<td class="py-2.5 px-4">
									<div class="font-medium text-text-1 flex items-center gap-1.5">
										<span>{u.fullName}</span>
										{#if u.isSelf}
											<span class="rounded bg-brand-500/15 px-1.5 py-0.5 text-[9.5px] font-mono text-brand-300">YOU</span>
										{/if}
									</div>
									<div class="text-[11px] font-mono text-text-3">{u.email}</div>
								</td>
								<td class="py-2.5 px-3">
									{#if u.role === 'admin'}
										<span class="inline-flex items-center gap-1 rounded bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-mono font-semibold text-amber-300 uppercase">
											<ShieldCheck class="h-3 w-3" />
											<span>Admin</span>
										</span>
									{:else}
										<span class="inline-flex items-center rounded bg-surface-2 border border-border px-2 py-0.5 text-[10px] font-mono text-text-2 uppercase">
											User
										</span>
									{/if}
								</td>
								<td class="py-2.5 px-3">
									{#if u.role === 'admin'}
										<span class="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-400">
											<CheckCircle2 class="h-3 w-3" />
											<span>Server Keys{u.hasOwnApiKeys ? ` + ${u.ownProviders.join(',')}` : ''}</span>
										</span>
									{:else if u.hasOwnApiKeys}
										<span class="inline-flex items-center gap-1 rounded bg-emerald-500/10 border border-emerald-500/25 px-1.5 py-0.5 text-[10.5px] font-mono text-emerald-300">
											<Key class="h-2.5 w-2.5" />
											<span>BYOK: {u.ownProviders.join(', ')}</span>
										</span>
									{:else}
										<span class="text-[11px] font-mono text-text-3">No key (isolated)</span>
									{/if}
								</td>
								<td class="py-2.5 px-3 font-mono text-[11px] text-text-2">
									<div class="flex items-center gap-2">
										<span>{u.applicationsCount} apps</span>
										{#if u.hasCv}
											<span class="inline-flex items-center gap-0.5 text-emerald-400" title="CV uploaded">
												<FileText class="h-3 w-3" />
												<span>CV</span>
											</span>
										{/if}
									</div>
								</td>
								<td class="py-2.5 px-3 font-mono text-[11px] text-text-2">
									{u.activeSessionsCount} active
								</td>
								<td class="py-2.5 px-3 font-mono text-[11px] text-text-3">
									{formatDate(u.createdAt)}
								</td>
								<td class="py-2.5 px-4 text-right">
									<div class="inline-flex items-center gap-1">
										<button
											type="button"
											disabled={u.isSelf || busyUserId === u.id}
											onclick={() => handleToggleRole(u)}
											title={u.isSelf ? 'Cannot modify own admin role' : u.role === 'admin' ? 'Demote to regular user' : 'Promote to admin'}
											class="h-7 px-2 rounded-[5px] border border-border bg-surface-2 hover:bg-surface-3 text-text-2 hover:text-text-1 inline-flex items-center gap-1 text-[11px] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
										>
											{#if u.role === 'admin'}
												<UserMinus class="h-3 w-3 text-amber-400" />
												<span>Demote</span>
											{:else}
												<UserCheck class="h-3 w-3 text-emerald-400" />
												<span>Make Admin</span>
											{/if}
										</button>

										<button
											type="button"
											disabled={busyUserId === u.id || u.activeSessionsCount === 0}
											onclick={() => handleRevokeSessions(u)}
											title="Revoke active sessions"
											class="h-7 w-7 rounded-[5px] border border-border bg-surface-2 hover:bg-surface-3 text-text-2 hover:text-amber-300 inline-flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
										>
											<LogOut class="h-3 w-3" />
										</button>

										<button
											type="button"
											disabled={u.isSelf || busyUserId === u.id}
											onclick={() => handleDeleteUser(u)}
											title={u.isSelf ? 'Cannot delete own account' : 'Delete user'}
											class="h-7 w-7 rounded-[5px] border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 inline-flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
										>
											<Trash2 class="h-3 w-3" />
										</button>
									</div>
								</td>
							</tr>
						{/each}
					{/if}
				</tbody>
			</table>
		</div>
	</div>
</div>
