<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Track renewals on subscriptions so the super admin can see renewed plans and
 * so the renewal flow can extend validity from the existing expiry date.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('subscriptions', function (Blueprint $table) {
            $table->timestamp('renewed_at')->nullable()->after('ends_at');
            $table->unsignedInteger('renewal_count')->default(0)->after('renewed_at');
        });
    }

    public function down(): void
    {
        Schema::table('subscriptions', function (Blueprint $table) {
            $table->dropColumn(['renewed_at', 'renewal_count']);
        });
    }
};
