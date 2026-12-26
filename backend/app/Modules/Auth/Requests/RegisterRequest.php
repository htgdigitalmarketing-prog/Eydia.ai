<?php

namespace App\Modules\Auth\Requests;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;

class RegisterRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true; // public endpoint
    }

    public function rules(): array
    {
        return [
            'company_name' => ['required', 'string', 'max:255'],
            'name'         => ['required', 'string', 'max:255'],
            // Global uniqueness at signup keeps one email → one owner account simple.
            // Ignore soft-deleted accounts so a returning (deleted) user can sign up again.
            'email'        => ['required', 'email', 'max:255', Rule::unique('users', 'email')->whereNull('deleted_at')],
            'password'     => ['required', 'confirmed', Password::min(8)->mixedCase()->numbers()],
            'phone'        => ['nullable', 'string', 'max:32'],
            // Marketing page this signup entered from (HOME / GBP / WHATSAPP);
            // logs a platform lead for BDM follow-up.
            'source'       => ['sometimes', 'nullable', 'string', 'max:16'],
        ];
    }

    public function withValidator($validator): void
    {
        $validator->after(function ($validator) {
            // A number already in use by an ACTIVE account cannot start a second
            // signup (otherwise OTP later can't tell the accounts apart).
            $phone = (string) $this->input('phone', '');
            if ($phone !== '' && app(\App\Modules\Auth\Services\OtpService::class)->phoneTakenByAnother($phone, 0)) {
                $validator->errors()->add('phone', 'This mobile number is already used by another account.');
            }
        });
    }
}
