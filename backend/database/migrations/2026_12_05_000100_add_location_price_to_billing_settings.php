<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Per-location add-on pricing (Super Admin decides the price of ONE extra GBP
 * location). A client whose location slots are full can buy more at this price
 * via Razorpay; each purchase raises their location limit. GST-inclusive, like
 * credit packs. Stored on the pricing singleton (billing_settings).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('billing_settings', function (Blueprint $table) {
            $table->decimal('location_price', 10, 2)->default(0)->after('offer_active');
            $table->unsignedTinyInteger('location_gst_rate')->default(18)->after('location_price');
        });
    }

    public function down(): void
    {
        Schema::table('billing_settings', function (Blueprint $table) {
            $table->dropColumn(['location_price', 'location_gst_rate']);
        });
    }
};
